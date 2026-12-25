// Math commands shared by every article.
//
// The name is what you type after the backslash. The value is the KaTeX it
// expands to. #1, #2, ... are arguments, so `\norm#1` is used as `\norm{x}`.
//
//   \bigo     → \mathcal{O}
//   \norm{x}  → \left\| x \right\|
//
// The Ctrl+Shift+V preview reads .vscode/settings.json, not this file.
// Copy any new command into markdown.math.macros there too.

const definitions = {
  bigo: '\\mathcal{O}',
  mathbbm: '\\def\\bbmDiscard##1{\\mathord{\\vphantom{1}\\char"1D7D9\\relax}}\\bbmDiscard{#1}',
  shape: '\\overset{\\scriptscriptstyle\\color{royalblue}{\\vphantom{d_k}(#2)}}{\\vphantom{H^{T}}#1}',
}

export const katexMacros = Object.fromEntries(
  Object.entries(definitions).map(([name, replacement]) => [`\\${name}`, replacement]),
)

export const macrosForShapes = (visible) => ({
  ...katexMacros,
  ...(visible ? {} : { '\\shape': '\\def\\shapeDiscard##1{}\\shapeDiscard{#2}#1' }),
})
