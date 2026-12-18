/** Vite's `?raw` import: the file's text, for the saved replies that are not JSON. */
declare module "*.txt?raw" {
  const text: string;
  export default text;
}
