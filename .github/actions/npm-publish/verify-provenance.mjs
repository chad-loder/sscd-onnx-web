// Confirms the registry serves a SLSA v1 provenance statement for NAME@VERSION whose subject is the published tarball
// (by its sha512, from INTEGRITY) and whose build ran this repository's release workflow at this ref. The registry can
// take a moment to index a new version, so this retries for about two minutes.

const { REGISTRY_HOST, NAME, VERSION, INTEGRITY, GITHUB_REPOSITORY, GITHUB_REF } = process.env;
const SLSA = "https://slsa.dev/provenance/v1";
const WORKFLOW = ".github/workflows/release.yml";

const want = Buffer.from(INTEGRITY.replace(/^sha512-/, ""), "base64").toString("hex");
// A scoped name keeps its leading @ and encodes the slash: @scope%2Fname.
const path = NAME.startsWith("@") ? `@${encodeURIComponent(NAME.slice(1))}` : encodeURIComponent(NAME);
const url = `https://${REGISTRY_HOST}/-/npm/v1/attestations/${path}@${encodeURIComponent(VERSION)}`;

function check(body) {
  const slsa = body.attestations?.find((a) => a.predicateType === SLSA);
  if (!slsa) {
    return "no SLSA provenance attestation";
  }
  const statement = JSON.parse(Buffer.from(slsa.bundle.dsseEnvelope.payload, "base64").toString("utf8"));
  const subject = statement.subject?.[0];
  if (subject?.digest?.sha512 !== want) {
    return `provenance subject sha512 ${subject?.digest?.sha512} is not the tarball's ${want}`;
  }
  const workflow = statement.predicate?.buildDefinition?.externalParameters?.workflow ?? {};
  const expected = { repository: `https://github.com/${GITHUB_REPOSITORY}`, path: WORKFLOW, ref: GITHUB_REF };
  for (const [key, value] of Object.entries(expected)) {
    if (workflow[key] !== value) {
      return `provenance workflow ${key} is ${workflow[key]}, expected ${value}`;
    }
  }
  return null;
}

let problem = "not fetched";
for (let attempt = 0; attempt < 12; attempt++) {
  const res = await fetch(url);
  problem = res.ok ? check(await res.json()) : `${url} answered HTTP ${res.status}`;
  if (problem === null) {
    console.log(`${NAME}@${VERSION}: SLSA provenance for sha512 ${want.slice(0, 16)}… from ${GITHUB_REPOSITORY} ${WORKFLOW} ${GITHUB_REF}`);
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 10_000));
}
console.log(`::error::${problem}`);
process.exit(1);
