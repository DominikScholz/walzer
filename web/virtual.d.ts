/** web/compiler.worker.ts bundled into one classic script (see vite.config.ts). */
declare module "virtual:compiler-script" {
  const script: string;
  export default script;
}
