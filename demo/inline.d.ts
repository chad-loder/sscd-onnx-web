// Modules the demo build resolves to files embedded in the page.
declare module "inline:worker" {
  const source: string;
  export default source;
}

declare module "inline:*.wasm" {
  const bytes: Uint8Array;
  export default bytes;
}
