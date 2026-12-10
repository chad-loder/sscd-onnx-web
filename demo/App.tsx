import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { CDN_RUNTIME, type Download, MODEL, SSCDEmbedder, THRESHOLD, cosine } from "../src/index.js";
import { inlinedAssets } from "./assets.js";
import {
  CATALOGS,
  type Format,
  LOCALE_NAMES,
  LOCALES,
  type Locale,
  type Messages,
  formatLocale,
  formatter,
  pickLocale,
} from "./i18n.js";

const THRESHOLD_GUIDE = "https://github.com/chad-loder/sscd-onnx/blob/main/docs/guides.md#choose-a-threshold";
const LANG_KEY = "sscd-onnx-lang";
/** Precision of the 0.37 threshold on CD10K, as the threshold guide reports it. */
const THRESHOLD_PRECISION = 0.99;

/** Material Design's "translate" icon (Apache-2.0), the language switch's usual symbol. */
const TRANSLATE_ICON =
  "m12.87 15.07-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 " +
  "11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11zM18.5 10h-2L12 " +
  "22h2l1.12-3h4.75L21 22h2zm-2.62 7 1.62-4.33L19.12 17z";

/**
 * "Language" in every language the page offers, the current one first, each marked with its `lang` so a screen
 * reader voices it in that language: whoever cannot read the current one can still find the switch.
 */
function LanguageWords({ current }: { current: Locale }) {
  const seen = new Set<string>();
  const order = [current, ...LOCALES.filter((l) => l !== current)].filter(
    (l) => !seen.has(CATALOGS[l].language) && seen.add(CATALOGS[l].language),
  );
  return order.map((l, i) => (
    <span key={l} lang={l}>
      {i > 0 && ", "}
      {CATALOGS[l].language}
    </span>
  ));
}

interface Progress {
  loaded: number;
  total: number | null;
}

type Downloads = Partial<Record<Download, Progress>>;
type Engine =
  | { phase: "loading"; downloads: Downloads }
  | { phase: "ready"; downloads: Downloads; sscd: SSCDEmbedder }
  | { phase: "failed"; downloads: Downloads; error: string };

interface Picture {
  blob: Blob;
  name: string;
  url: string;
  size: { w: number; h: number } | null;
  embedding: Float32Array | null;
  error: string | null;
  ms: number | null;
}

interface Text {
  m: Messages;
  f: Format;
}

function firstImage(files: Iterable<File> | null | undefined): File | null {
  for (const f of files ?? []) {
    if (f.type.startsWith("image/") || f.type === "") {
      return f;
    }
  }
  return null;
}

/** Saved language, or `null` where storage is blocked (sandboxed frames, some privacy settings). */
function savedLocale(): string | null {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

/** ?lang= wins, then the language picked in the menu earlier, then the browser's preferences. */
function initialLocale(): Locale {
  const asked = new URLSearchParams(location.search).get("lang") ?? savedLocale();
  return LOCALES.find((l) => l === asked) ?? pickLocale(navigator.languages);
}

function useText(): [Locale, (l: Locale) => void, Text] {
  const [locale, setLocale] = useState(initialLocale);
  const text = useMemo(
    () => ({ m: CATALOGS[locale], f: formatter(formatLocale(locale, navigator.languages)) }),
    [locale],
  );
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = text.m.docTitle;
  }, [locale, text]);
  const choose = (l: Locale) => {
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {
      // The choice then lasts for this page only.
    }
    setLocale(l);
  };
  return [locale, choose, text];
}

function useEngine(): Engine {
  const [engine, setEngine] = useState<Engine>({ phase: "loading", downloads: {} });
  useEffect(() => {
    let live = true;
    let sscd: SSCDEmbedder | null = null;
    const onProgress = (what: Download, loaded: number, total: number | null) =>
      live &&
      setEngine((e) => (e.phase === "loading" ? { ...e, downloads: { ...e.downloads, [what]: { loaded, total } } } : e));
    // ?backend=wasm skips WebGPU, to compare the two or work around a broken GPU driver.
    const forced = new URLSearchParams(location.search).get("backend");
    inlinedAssets()
      .then((assets) =>
        SSCDEmbedder.create({
          ...assets,
          runtime: CDN_RUNTIME,
          onProgress,
          ...(forced === "wasm" ? { backends: ["wasm"] } : {}),
        }).finally(() => URL.revokeObjectURL(String(assets.workerUrl))),
      )
      .then((s) => {
        sscd = s;
        if (!live) {
          s.close();
          return;
        }
        setEngine((e) => ({ phase: "ready", downloads: e.downloads, sscd: s }));
      })
      .catch((err: unknown) => live && setEngine((e) => ({ phase: "failed", downloads: e.downloads, error: String(err) })));
    return () => {
      live = false;
      sscd?.close();
    };
  }, []);
  return engine;
}

export function App() {
  const [locale, setLocale, text] = useText();
  const { m, f } = text;
  const engine = useEngine();
  const [pictures, setPictures] = useState<(Picture | null)[]>([null, null]);
  const [active, setActive] = useState(0);
  const inputs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];

  const place = (side: number, blob: Blob, name: string) => {
    setActive(side);
    setPictures((prev) => {
      const old = prev[side];
      if (old) {
        URL.revokeObjectURL(old.url);
      }
      const next = [...prev];
      next[side] = { blob, name, url: URL.createObjectURL(blob), size: null, embedding: null, error: null, ms: null };
      return next;
    });
  };

  const update = (side: number, blob: Blob, patch: Partial<Picture>) =>
    setPictures((prev) => {
      const cur = prev[side];
      if (!cur || cur.blob !== blob) {
        return prev;
      }
      const next = [...prev];
      next[side] = { ...cur, ...patch };
      return next;
    });

  // Embed each picture once the model is ready; a picture replaced meanwhile drops the stale result.
  useEffect(() => {
    if (engine.phase !== "ready") {
      return;
    }
    pictures.forEach((p, side) => {
      if (!p || p.embedding || p.error || p.ms !== null) {
        return;
      }
      update(side, p.blob, { ms: -1 });
      const t0 = performance.now();
      engine.sscd
        .embedDetailed([p.blob])
        .then(([r]) => update(side, p.blob, { embedding: r?.embedding ?? null, error: r?.error ?? null, ms: performance.now() - t0 }))
        .catch((err: unknown) => update(side, p.blob, { error: String(err), ms: performance.now() - t0 }));
    });
  }, [engine, pictures]);

  // Paste anywhere: into the focused pane, else the first empty one, else the last one used.
  useEffect(() => {
    const onPaste = (ev: ClipboardEvent) => {
      const file = firstImage(ev.clipboardData?.files);
      if (!file) {
        return;
      }
      ev.preventDefault();
      const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-side]");
      const side = focused ? Number(focused.dataset.side) : pictures.findIndex((p) => p === null);
      place(side >= 0 ? side : active, file, file.name || m.pasted);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });

  const [a, b] = pictures;
  const score = a?.embedding && b?.embedding ? cosine(a.embedding, b.embedding) : null;

  return (
    <main>
      <header>
        <div className="titlebar">
          <h1>{m.title}</h1>
          <label className="lang" title={[...new Set(LOCALES.map((l) => CATALOGS[l].language))].join(" · ")}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor">
              <path d={TRANSLATE_ICON} />
            </svg>
            <span className="visually-hidden">
              <LanguageWords current={locale} />
            </span>
            <select value={locale} onChange={(ev) => setLocale(ev.currentTarget.value as Locale)}>
              {LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {LOCALE_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>{m.intro}</p>
        <nav className="links">
          {LINKS.map(({ label, href }) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
        </nav>
        <Loading
          downloads={engine.downloads}
          text={text}
          status={
            engine.phase === "ready"
              ? m.ready(engine.sscd.backend === "webgpu" ? m.webgpu(engine.sscd.adapter) : m.wasm)
              : engine.phase === "failed"
                ? m.failed(engine.error)
                : null
          }
        />
      </header>

      <div className="panes">
        {m.sides.map((label, side) => {
          const p = pictures[side] ?? null;
          const open = () => inputs[side]?.current?.click();
          return (
            <section
              key={side}
              data-side={side}
              className={`pane${side === active ? " active" : ""}`}
              tabIndex={0}
              aria-label={m.paneLabel(label)}
              onFocus={() => setActive(side)}
              onClick={open}
              onKeyDown={(ev: KeyboardEvent) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  open();
                }
              }}
              onDragOver={(ev: DragEvent) => ev.preventDefault()}
              onDrop={(ev: DragEvent) => {
                ev.preventDefault();
                const file = firstImage(ev.dataTransfer.files);
                if (file) {
                  place(side, file, file.name);
                }
              }}
            >
              <input
                ref={inputs[side]}
                type="file"
                accept="image/*"
                hidden
                onChange={(ev) => {
                  const file = firstImage(ev.currentTarget.files);
                  if (file) {
                    place(side, file, file.name);
                  }
                  ev.currentTarget.value = "";
                }}
              />
              {p ? (
                <figure>
                  <img
                    src={p.url}
                    alt={p.name}
                    onLoad={(ev) => update(side, p.blob, { size: { w: ev.currentTarget.naturalWidth, h: ev.currentTarget.naturalHeight } })}
                  />
                  <figcaption>
                    <span className="name">{p.name}</span>
                    {p.size && ` · ${p.size.w} × ${p.size.h}`}
                    {p.error && <span className="error"> · {m.couldNotRead(p.error)}</span>}
                    {p.embedding && p.ms !== null && ` · ${m.embeddedIn(f.ms(p.ms))}`}
                    {!p.embedding && !p.error && engine.phase === "loading" && ` · ${m.waiting}`}
                    {!p.embedding && !p.error && engine.phase === "ready" && ` · ${m.embedding}`}
                  </figcaption>
                </figure>
              ) : (
                <p className="empty">
                  <strong>{label}</strong>
                  <br />
                  {m.dropHint}
                </p>
              )}
            </section>
          );
        })}
      </div>

      <Verdict score={score} text={text} />
    </main>
  );
}

const DOWNLOADS: { what: Download; size: number; from: string }[] = [
  { what: "model", size: MODEL.size, from: "Hugging Face" },
  { what: "runtime", size: 29_520_971, from: "jsDelivr" },
];

const LINKS: { label: string; href: string }[] = [
  { label: "sscd-onnx-web", href: "https://github.com/chad-loder/sscd-onnx-web" },
  { label: "sscd-onnx", href: "https://github.com/chad-loder/sscd-onnx" },
  { label: "Hugging Face", href: "https://huggingface.co/chadloder/sscd-onnx" },
  { label: "SSCD (arXiv)", href: "https://arxiv.org/abs/2202.10261" },
];

/**
 * One bar per download and a status line below them. The bars stay after loading, showing each download as done, so
 * the panes below never move when the engine becomes ready.
 */
function Loading({
  downloads,
  text: { m, f },
  status,
}: {
  downloads: Partial<Record<Download, Progress>>;
  text: Text;
  status: string | null;
}) {
  const done = DOWNLOADS.every(({ what }) => {
    const p = downloads[what];
    return p !== undefined && p.total !== null && p.loaded >= p.total;
  });
  return (
    <div className="loading" role="status" aria-live="polite">
      {DOWNLOADS.map(({ what, size, from }) => {
        const p = downloads[what];
        const total = p?.total ?? size;
        const finished = p !== undefined && p.loaded >= total;
        return (
          <label key={what} className="download">
            <span>
              {what === "model" ? m.model : m.runtime}
              <span className="detail">
                {" · "}
                {finished ? m.done(f.mb(total)) : m.progress(f.mb(p?.loaded ?? 0), f.mb(total), from)}
              </span>
            </span>
            <progress max={total} value={p?.loaded ?? 0} />
          </label>
        );
      })}
      <p className="status">{status ?? (done ? m.starting : m.downloadNote)}</p>
    </div>
  );
}

function Verdict({ score, text: { m, f } }: { score: number | null; text: Text }) {
  if (score === null) {
    return (
      <section className="verdict" aria-live="polite">
        <p>{m.addBoth}</p>
      </section>
    );
  }
  const copy = score >= THRESHOLD;
  const pct = (v: number) => `${(Math.max(0, Math.min(1, v)) * 100).toFixed(1)}%`;
  const explain = m.explain(f.threshold(THRESHOLD), f.percent(THRESHOLD_PRECISION), f.one, f.zero);
  return (
    <section className={`verdict ${copy ? "copy" : "distinct"}`} aria-live="polite">
      <p className="headline">
        {copy ? m.copy : m.notCopy} <span className="score">{m.cosine(f.score(score))}</span>
      </p>
      <div className="meter" role="img" aria-label={m.meter(f.score(score))}>
        <div className="fill" style={{ width: pct(score) }} />
        <div className="mark" style={{ left: pct(THRESHOLD) }} title={m.thresholdMark(f.threshold(THRESHOLD))} />
      </div>
      <p>
        {explain.before}
        <a href={THRESHOLD_GUIDE} target="_blank" rel="noreferrer">
          {explain.link}
        </a>
        {explain.after}
      </p>
    </section>
  );
}
