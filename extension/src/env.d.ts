// esbuild importe les .css de l'extension comme du texte (loader « text ») :
// le panneau les injecte dans son shadow DOM.
declare module '*.css' {
  const css: string;
  export default css;
}
