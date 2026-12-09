/**
 * The demo's text in each supported locale. Every catalog implements `Messages`, so a missing or misspelled message
 * fails the typecheck. Messages take numbers already formatted for the locale, through `Format`.
 */

export const LOCALES = ["en", "es-419", "es", "fr-CA", "fr", "de", "pt-BR", "uk", "ja", "ko", "zh-Hans"] as const;
export type Locale = (typeof LOCALES)[number];

/** Each locale's name in its own language, for the language menu. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  "es-419": "Español (Latinoamérica)",
  es: "Español (España)",
  "fr-CA": "Français (Canada)",
  fr: "Français (France)",
  de: "Deutsch",
  "pt-BR": "Português (Brasil)",
  uk: "Українська",
  ja: "日本語",
  ko: "한국어",
  "zh-Hans": "简体中文",
};

/** The explanation under the verdict, split around its link. */
interface Explanation {
  before: string;
  link: string;
  after: string;
}

export interface Messages {
  docTitle: string;
  title: string;
  intro: string;
  language: string;
  ready(where: string): string;
  webgpu(adapter: string | null): string;
  wasm: string;
  failed(error: string): string;
  model: string;
  runtime: string;
  progress(loaded: string, total: string, source: string): string;
  done(total: string): string;
  starting: string;
  downloadNote: string;
  sides: readonly [string, string];
  paneLabel(side: string): string;
  dropHint: string;
  pasted: string;
  couldNotRead(error: string): string;
  embeddedIn(ms: string): string;
  waiting: string;
  embedding: string;
  addBoth: string;
  copy: string;
  notCopy: string;
  cosine(score: string): string;
  meter(score: string): string;
  thresholdMark(threshold: string): string;
  explain(threshold: string, precision: string, one: string, zero: string): Explanation;
}

const en: Messages = {
  docTitle: "Detect duplicate images in the browser",
  title: "Detect duplicate images",
  intro:
    "Put two images side by side to see whether one is a copy of the other: a crop, a rescale, a recompression, a " +
    "filter, a mirror or an edit. Images stay on this device; the page has no server.",
  language: "Language",
  ready: (where) => `Ready, running on ${where}.`,
  webgpu: (adapter) => (adapter ? `WebGPU (${adapter})` : "WebGPU"),
  wasm: "WebAssembly on the CPU",
  failed: (error) => `The model could not load: ${error}`,
  model: "Model",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} of ${total} MB from ${source}`,
  done: (total) => `${total} MB, done`,
  starting: "Starting the model…",
  downloadNote: "Both download once; later visits load them from the browser's cache. You can add images now.",
  sides: ["Left image", "Right image"],
  paneLabel: (side) => `${side}: drop, paste or choose a file`,
  dropHint: "Drop, paste or click to choose",
  pasted: "pasted image",
  couldNotRead: (error) => `could not read: ${error}`,
  embeddedIn: (ms) => `embedded in ${ms} ms`,
  waiting: "waiting for the model",
  embedding: "embedding…",
  addBoth: "Add an image on each side to compare them.",
  copy: "Copy",
  notCopy: "Not a copy",
  cosine: (score) => `cosine similarity ${score}`,
  meter: (score) => `similarity ${score} on a scale from 0 to 1`,
  thresholdMark: (t) => `threshold ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `Identical images score ${one}; unrelated images score near ${zero}. This page calls a pair a copy at ${t} or ` +
      `above, the package default, which gave ${precision} precision on the CD10K benchmark. Each application has its ` +
      "own idea of what counts as similar, so pick yours from your own images: see ",
    link: "choosing a threshold",
    after: ".",
  }),
};

/** Latin American and European Spanish share most text; these are the words that differ. */
function spanish(add: string, addImperative: string, byDefault: string): Messages {
  return {
    docTitle: "Detecta imágenes duplicadas en el navegador",
    title: "Detecta imágenes duplicadas",
    intro:
      "Coloca dos imágenes una al lado de la otra para saber si una es copia de la otra: un recorte, un cambio de " +
      "tamaño, una recompresión, un filtro, un reflejo o una edición. Las imágenes no salen de este dispositivo; la " +
      "página no tiene servidor.",
    language: "Idioma",
    ready: (where) => `Listo. Se ejecuta en ${where}.`,
    webgpu: (adapter) => (adapter ? `WebGPU (${adapter})` : "WebGPU"),
    wasm: "WebAssembly en la CPU",
    failed: (error) => `No se pudo cargar el modelo: ${error}`,
    model: "Modelo",
    runtime: "ONNX Runtime",
    progress: (loaded, total, source) => `${loaded} de ${total} MB desde ${source}`,
    done: (total) => `${total} MB, listo`,
    starting: "Iniciando el modelo…",
    downloadNote: `Ambos se descargan una sola vez; en las siguientes visitas se cargan desde la caché del navegador. Ya puedes ${add} imágenes.`,
    sides: ["Imagen izquierda", "Imagen derecha"],
    paneLabel: (side) => `${side}: arrastra, pega o elige un archivo`,
    dropHint: "Arrastra, pega o haz clic para elegir",
    pasted: "imagen pegada",
    couldNotRead: (error) => `no se pudo leer: ${error}`,
    embeddedIn: (ms) => `procesada en ${ms} ms`,
    waiting: "esperando el modelo",
    embedding: "procesando…",
    addBoth: `${addImperative} una imagen a cada lado para compararlas.`,
    copy: "Copia",
    notCopy: "No es copia",
    cosine: (score) => `similitud coseno ${score}`,
    meter: (score) => `similitud ${score} en una escala de 0 a 1`,
    thresholdMark: (t) => `umbral ${t}`,
    explain: (t, precision, one, zero) => ({
      before:
        `Las imágenes idénticas obtienen ${one}, y las que no tienen relación, cerca de ${zero}. Esta página considera ` +
        `copia un par a partir de ${t}, el valor ${byDefault} del paquete, que dio una precisión del ${precision} en ` +
        "la prueba CD10K. Cada aplicación tiene su propia idea de qué es similar, así que elige tu umbral con tus " +
        "propias imágenes: consulta ",
      link: "cómo elegir un umbral",
      after: ".",
    }),
  };
}

/**
 * French for France and for Canada. They differ in typography: France puts a narrow no-break space before ; : ! ?,
 * Canada a no-break space before the colon only.
 */
function french(colon: string, semi: string): Messages {
  return {
    docTitle: "Détectez les images en double dans le navigateur",
    title: "Détectez les images en double",
    intro:
      `Placez deux images côte à côte pour savoir si l'une est une copie de l'autre${colon} recadrage, ` +
      "redimensionnement, recompression, filtre, miroir ou retouche. Les images restent sur cet appareil" +
      `${semi} la page n'a pas de serveur.`,
    language: "Langue",
    ready: (where) => `Prêt, exécution sur ${where}.`,
    webgpu: (adapter) => (adapter ? `WebGPU (${adapter})` : "WebGPU"),
    wasm: "WebAssembly sur le processeur",
    failed: (error) => `Le modèle n'a pas pu être chargé${colon} ${error}`,
    model: "Modèle",
    runtime: "ONNX Runtime",
    progress: (loaded, total, source) => `${loaded} sur ${total} Mo depuis ${source}`,
    done: (total) => `${total} Mo, terminé`,
    starting: "Démarrage du modèle…",
    downloadNote:
      `Les deux ne se téléchargent qu'une fois${semi} ensuite, ils se chargent depuis le cache du navigateur. ` +
      "Vous pouvez déjà ajouter des images.",
    sides: ["Image de gauche", "Image de droite"],
    paneLabel: (side) => `${side}${colon} déposez, collez ou choisissez un fichier`,
    dropHint: "Déposez, collez ou cliquez pour choisir",
    pasted: "image collée",
    couldNotRead: (error) => `lecture impossible${colon} ${error}`,
    embeddedIn: (ms) => `traitée en ${ms} ms`,
    waiting: "en attente du modèle",
    embedding: "traitement…",
    addBoth: "Ajoutez une image de chaque côté pour les comparer.",
    copy: "Copie",
    notCopy: "Pas une copie",
    cosine: (score) => `similarité cosinus ${score}`,
    meter: (score) => `similarité ${score} sur une échelle de 0 à 1`,
    thresholdMark: (t) => `seuil ${t}`,
    explain: (t, precision, one, zero) => ({
      before:
        `Des images identiques obtiennent ${one}${semi} des images sans rapport, près de ${zero}. Cette page considère ` +
        `une paire comme une copie à partir de ${t}, la valeur par défaut du paquet, qui a donné une précision de ` +
        `${precision} sur le banc d'essai CD10K. Chaque application a sa propre idée de ce qui est similaire${colon} ` +
        "choisissez votre seuil à partir de vos propres images. Voir ",
      link: "choisir un seuil",
      after: ".",
    }),
  };
}

const de: Messages = {
  docTitle: "Doppelte Bilder im Browser erkennen",
  title: "Doppelte Bilder erkennen",
  intro:
    "Legen Sie zwei Bilder nebeneinander, um zu prüfen, ob eines eine Kopie des anderen ist: ein Ausschnitt, eine " +
    "Größenänderung, eine erneute Komprimierung, ein Filter, eine Spiegelung oder eine Bearbeitung. Die Bilder bleiben " +
    "auf diesem Gerät; die Seite hat keinen Server.",
  language: "Sprache",
  ready: (where) => `Bereit, läuft mit ${where}.`,
  webgpu: (adapter) => (adapter ? `WebGPU (${adapter})` : "WebGPU"),
  wasm: "WebAssembly auf der CPU",
  failed: (error) => `Das Modell konnte nicht geladen werden: ${error}`,
  model: "Modell",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} von ${total} MB (${source})`,
  done: (total) => `${total} MB, fertig`,
  starting: "Modell wird gestartet …",
  downloadNote:
    "Beides wird nur einmal heruntergeladen; spätere Besuche laden es aus dem Browser-Cache. Sie können schon Bilder " +
    "hinzufügen.",
  sides: ["Linkes Bild", "Rechtes Bild"],
  paneLabel: (side) => `${side}: ablegen, einfügen oder Datei auswählen`,
  dropHint: "Ablegen, einfügen oder zum Auswählen klicken",
  pasted: "eingefügtes Bild",
  couldNotRead: (error) => `nicht lesbar: ${error}`,
  embeddedIn: (ms) => `in ${ms} ms verarbeitet`,
  waiting: "wartet auf das Modell",
  embedding: "wird verarbeitet …",
  addBoth: "Fügen Sie auf jeder Seite ein Bild hinzu, um die beiden zu vergleichen.",
  copy: "Kopie",
  notCopy: "Keine Kopie",
  cosine: (score) => `Kosinus-Ähnlichkeit ${score}`,
  meter: (score) => `Ähnlichkeit ${score} auf einer Skala von 0 bis 1`,
  thresholdMark: (t) => `Schwellenwert ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `Identische Bilder erreichen ${one}, nicht verwandte Bilder etwa ${zero}. Diese Seite wertet ein Paar ab ${t} ` +
      `als Kopie. Das ist der Standardwert des Pakets, der im CD10K-Benchmark eine Präzision von ${precision} ` +
      "erreichte. Jede Anwendung hat ihre eigene Vorstellung davon, was als ähnlich gilt; wählen Sie Ihren Wert " +
      "anhand eigener Bilder. Siehe ",
    link: "Schwellenwert wählen",
    after: ".",
  }),
};

const ja: Messages = {
  docTitle: "ブラウザーで重複画像を検出",
  title: "重複画像を検出",
  intro:
    "2 枚の画像を並べて、一方がもう一方のコピーかどうかを確かめます。切り抜き、拡大縮小、再圧縮、フィルター、" +
    "左右反転、編集に対応します。画像はこのデバイスから外に出ません。このページにはサーバーがありません。",
  language: "言語",
  ready: (where) => `準備完了：${where} で実行中です。`,
  webgpu: (adapter) => (adapter ? `WebGPU（${adapter}）` : "WebGPU"),
  wasm: "CPU 上の WebAssembly",
  failed: (error) => `モデルを読み込めませんでした：${error}`,
  model: "モデル",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} / ${total} MB（${source} から）`,
  done: (total) => `${total} MB、完了`,
  starting: "モデルを起動しています…",
  downloadNote: "どちらも初回のみダウンロードされ、次回以降はブラウザーのキャッシュから読み込まれます。画像は今すぐ追加できます。",
  sides: ["左の画像", "右の画像"],
  paneLabel: (side) => `${side}：ドロップ、貼り付け、またはファイルを選択`,
  dropHint: "ドロップ、貼り付け、またはクリックして選択",
  pasted: "貼り付けた画像",
  couldNotRead: (error) => `読み込めません：${error}`,
  embeddedIn: (ms) => `${ms} ms で処理`,
  waiting: "モデルを待っています",
  embedding: "処理中…",
  addBoth: "比較するには、左右それぞれに画像を追加してください。",
  copy: "コピー",
  notCopy: "コピーではありません",
  cosine: (score) => `コサイン類似度 ${score}`,
  meter: (score) => `類似度 ${score}（0〜1 の尺度）`,
  thresholdMark: (t) => `しきい値 ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `同一の画像は ${one}、無関係な画像は ${zero} 前後になります。このページでは ${t} 以上をコピーと判定します。` +
      `これはパッケージの既定値で、CD10K ベンチマークでの適合率は ${precision} でした。何を「似ている」とみなすかは` +
      "用途によって異なるため、ご自身の画像で値を決めてください。詳しくは",
    link: "しきい値の選び方",
    after: "をご覧ください。",
  }),
};

const zhHans: Messages = {
  docTitle: "在浏览器中检测重复图片",
  title: "检测重复图片",
  intro:
    "将两张图片并排放置，判断其中一张是否为另一张的副本：裁剪、缩放、重新压缩、滤镜、镜像或编辑。" +
    "图片不会离开此设备；本页面没有服务器。",
  language: "语言",
  ready: (where) => `已就绪，正在 ${where} 上运行。`,
  webgpu: (adapter) => (adapter ? `WebGPU（${adapter}）` : "WebGPU"),
  wasm: "CPU 上的 WebAssembly",
  failed: (error) => `无法加载模型：${error}`,
  model: "模型",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} / ${total} MB，来自 ${source}`,
  done: (total) => `${total} MB，已完成`,
  starting: "正在启动模型…",
  downloadNote: "两者都只需下载一次，之后访问会从浏览器缓存加载。现在就可以添加图片。",
  sides: ["左侧图片", "右侧图片"],
  paneLabel: (side) => `${side}：拖放、粘贴或选择文件`,
  dropHint: "拖放、粘贴或点击选择",
  pasted: "粘贴的图片",
  couldNotRead: (error) => `无法读取：${error}`,
  embeddedIn: (ms) => `处理用时 ${ms} 毫秒`,
  waiting: "正在等待模型",
  embedding: "正在处理…",
  addBoth: "在左右两侧各添加一张图片即可比较。",
  copy: "是副本",
  notCopy: "不是副本",
  cosine: (score) => `余弦相似度 ${score}`,
  meter: (score) => `相似度 ${score}（范围 0 到 1）`,
  thresholdMark: (t) => `阈值 ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `完全相同的图片得分为 ${one}，无关的图片接近 ${zero}。本页面将得分不低于 ${t} 的一对图片判定为副本，` +
      `这是软件包的默认值，在 CD10K 基准测试中的精确率为 ${precision}。不同应用对“相似”的理解各不相同，` +
      "请用您自己的图片来选定阈值：参见",
    link: "如何选择阈值",
    after: "。",
  }),
};

const ptBR: Messages = {
  docTitle: "Detecte imagens duplicadas no navegador",
  title: "Detecte imagens duplicadas",
  intro:
    "Coloque duas imagens lado a lado para ver se uma é cópia da outra: um recorte, um redimensionamento, uma " +
    "recompressão, um filtro, um espelhamento ou uma edição. As imagens ficam neste dispositivo; a página não tem " +
    "servidor.",
  language: "Idioma",
  ready: (where) => `Pronto, executando em ${where}.`,
  webgpu: (adapter) => (adapter ? `WebGPU (${adapter})` : "WebGPU"),
  wasm: "WebAssembly na CPU",
  failed: (error) => `Não foi possível carregar o modelo: ${error}`,
  model: "Modelo",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} de ${total} MB (${source})`,
  done: (total) => `${total} MB, concluído`,
  starting: "Iniciando o modelo…",
  downloadNote:
    "Os dois são baixados uma única vez; nas próximas visitas, carregam do cache do navegador. Você já pode " +
    "adicionar imagens.",
  sides: ["Imagem da esquerda", "Imagem da direita"],
  paneLabel: (side) => `${side}: arraste, cole ou escolha um arquivo`,
  dropHint: "Arraste, cole ou clique para escolher",
  pasted: "imagem colada",
  couldNotRead: (error) => `não foi possível ler: ${error}`,
  embeddedIn: (ms) => `processada em ${ms} ms`,
  waiting: "aguardando o modelo",
  embedding: "processando…",
  addBoth: "Adicione uma imagem de cada lado para compará-las.",
  copy: "Cópia",
  notCopy: "Não é cópia",
  cosine: (score) => `similaridade de cosseno ${score}`,
  meter: (score) => `similaridade ${score} em uma escala de 0 a 1`,
  thresholdMark: (t) => `limiar ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `Imagens idênticas recebem ${one}; imagens sem relação ficam perto de ${zero}. Esta página considera um par ` +
      `como cópia a partir de ${t}, o padrão do pacote, que teve ${precision} de precisão no benchmark CD10K. Cada ` +
      "aplicação tem sua própria noção do que é semelhante, então escolha o seu limiar com as suas próprias " +
      "imagens: veja ",
    link: "como escolher um limiar",
    after: ".",
  }),
};

const uk: Messages = {
  docTitle: "Виявляйте дублікати зображень у браузері",
  title: "Виявляйте дублікати зображень",
  intro:
    "Розмістіть два зображення поруч, щоб перевірити, чи є одне копією іншого: обрізаним, масштабованим, повторно " +
    "стиснутим, із фільтром, віддзеркаленим чи відредагованим. Зображення не залишають цей пристрій; сторінка не має " +
    "сервера.",
  language: "Мова",
  ready: (where) => `Готово, працює на ${where}.`,
  webgpu: (adapter) => (adapter ? `WebGPU (${adapter})` : "WebGPU"),
  wasm: "WebAssembly на процесорі",
  failed: (error) => `Не вдалося завантажити модель: ${error}`,
  model: "Модель",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} з ${total} МБ (${source})`,
  done: (total) => `${total} МБ, готово`,
  starting: "Запуск моделі…",
  downloadNote:
    "Обидва файли завантажуються лише раз; під час наступних відвідувань вони беруться з кешу браузера. Зображення " +
    "можна додавати вже зараз.",
  sides: ["Ліве зображення", "Праве зображення"],
  paneLabel: (side) => `${side}: перетягніть, вставте або виберіть файл`,
  dropHint: "Перетягніть, вставте або клацніть, щоб вибрати",
  pasted: "вставлене зображення",
  couldNotRead: (error) => `не вдалося прочитати: ${error}`,
  embeddedIn: (ms) => `оброблено за ${ms} мс`,
  waiting: "очікування моделі",
  embedding: "обробка…",
  addBoth: "Додайте зображення з кожного боку, щоб порівняти їх.",
  copy: "Копія",
  notCopy: "Не копія",
  cosine: (score) => `косинусна подібність ${score}`,
  meter: (score) => `подібність ${score} за шкалою від 0 до 1`,
  thresholdMark: (t) => `поріг ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `Однакові зображення отримують ${one}, непов’язані — близько ${zero}. Ця сторінка вважає пару копією від ${t}; ` +
      `це типове значення пакета, яке дало точність ${precision} на тесті CD10K. Кожен застосунок по-своєму розуміє, ` +
      "що вважати схожим, тож оберіть власний поріг на своїх зображеннях: див. ",
    link: "як вибрати поріг",
    after: ".",
  }),
};

const ko: Messages = {
  docTitle: "브라우저에서 중복 이미지 감지",
  title: "중복 이미지 감지",
  intro:
    "두 이미지를 나란히 놓고 한쪽이 다른 쪽의 복제본인지 확인합니다. 자르기, 크기 조정, 재압축, 필터, 좌우 반전, " +
    "편집을 감지합니다. 이미지는 이 기기를 벗어나지 않으며, 이 페이지에는 서버가 없습니다.",
  language: "언어",
  ready: (where) => `준비 완료: ${where}에서 실행 중입니다.`,
  webgpu: (adapter) => (adapter ? `WebGPU(${adapter})` : "WebGPU"),
  wasm: "CPU의 WebAssembly",
  failed: (error) => `모델을 불러오지 못했습니다: ${error}`,
  model: "모델",
  runtime: "ONNX Runtime",
  progress: (loaded, total, source) => `${loaded} / ${total} MB (${source})`,
  done: (total) => `${total} MB, 완료`,
  starting: "모델을 시작하는 중…",
  downloadNote: "둘 다 한 번만 다운로드되며, 이후 방문 시에는 브라우저 캐시에서 불러옵니다. 지금 바로 이미지를 추가할 수 있습니다.",
  sides: ["왼쪽 이미지", "오른쪽 이미지"],
  paneLabel: (side) => `${side}: 끌어다 놓기, 붙여넣기 또는 파일 선택`,
  dropHint: "끌어다 놓거나 붙여넣거나 클릭해서 선택",
  pasted: "붙여넣은 이미지",
  couldNotRead: (error) => `읽을 수 없음: ${error}`,
  embeddedIn: (ms) => `${ms}ms 만에 처리됨`,
  waiting: "모델을 기다리는 중",
  embedding: "처리 중…",
  addBoth: "비교하려면 양쪽에 이미지를 하나씩 추가하세요.",
  copy: "복제본",
  notCopy: "복제본 아님",
  cosine: (score) => `코사인 유사도 ${score}`,
  meter: (score) => `유사도 ${score}(0~1 척도)`,
  thresholdMark: (t) => `임계값 ${t}`,
  explain: (t, precision, one, zero) => ({
    before:
      `동일한 이미지는 ${one}, 관련 없는 이미지는 ${zero}에 가까운 점수를 받습니다. 이 페이지는 ${t} 이상인 쌍을 ` +
      `복제본으로 판정합니다. 이는 패키지 기본값으로, CD10K 벤치마크에서 ${precision}의 정밀도를 보였습니다. ` +
      "무엇을 유사하다고 볼지는 용도마다 다르므로, 직접 가진 이미지로 값을 정하세요. 자세한 내용은 ",
    link: "임계값 선택 방법",
    after: "을 참고하세요.",
  }),
};

export const CATALOGS: Record<Locale, Messages> = {
  en,
  "es-419": spanish("agregar", "Agrega", "predeterminado"),
  es: spanish("añadir", "Añade", "por defecto"),
  "fr-CA": french(" :", ";"),
  fr: french(" :", " ;"),
  de,
  "pt-BR": ptBR,
  uk,
  ja,
  ko,
  "zh-Hans": zhHans,
};

/**
 * The first preferred language with a catalog. Spanish outside Spain gets the Latin American catalog, French in
 * Canada the Canadian one, Portuguese anywhere the Brazilian one; Traditional Chinese has none and falls through to the next preference.
 */
export function pickLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    let l: Intl.Locale;
    try {
      l = new Intl.Locale(tag).maximize();
    } catch {
      continue;
    }
    switch (l.language) {
      case "en":
      case "de":
      case "ja":
      case "ko":
      case "uk":
        return l.language;
      case "pt":
        return "pt-BR";
      case "es":
        return l.region === "ES" ? "es" : "es-419";
      case "fr":
        return l.region === "CA" ? "fr-CA" : "fr";
      case "zh":
        if (l.script === "Hans") {
          return "zh-Hans";
        }
        break;
    }
  }
  return "en";
}

/**
 * The locale for numbers: the browser's own tag when it is the catalog's language, so regional formats survive
 * (en-GB, de-AT), else the catalog's tag.
 */
export function formatLocale(locale: Locale, preferred: readonly string[]): string {
  const language = locale.split("-")[0];
  const own = preferred.find((tag) => tag.split("-")[0] === language);
  return own && pickLocale([own]) === locale ? own : locale;
}

export interface Format {
  score(v: number): string;
  threshold(v: number): string;
  one: string;
  zero: string;
  percent(v: number): string;
  mb(bytes: number): string;
  ms(v: number): string;
}

export function formatter(tag: string): Format {
  const n = (opts: Intl.NumberFormatOptions) => new Intl.NumberFormat(tag, opts);
  const score = n({ minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const short = n({ maximumFractionDigits: 2 });
  const tenth = n({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const whole = n({ maximumFractionDigits: 0 });
  const percent = n({ style: "percent", maximumFractionDigits: 0 });
  return {
    score: (v) => score.format(v),
    threshold: (v) => short.format(v),
    one: tenth.format(1),
    zero: tenth.format(0),
    percent: (v) => percent.format(v),
    mb: (bytes) => (bytes < 10e6 ? tenth : whole).format(bytes / 1e6),
    ms: (v) => whole.format(v),
  };
}
