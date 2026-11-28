/**
 * Load the browser bundle in Node for unit tests: stub the module-loader
 * bootstrap, capture the factory, and hand it inert React/ReactDOM stubs.
 * The factory is captured once; later calls can re-instantiate the module with
 * a different React stub (for render-level smoke tests).
 * @returns the plugin module (including the pure-function test seam).
 */
let captured

/** @returns the bundle factory, importing the file only once. */
export async function captureFactory() {
  if (captured !== undefined) return captured
  globalThis.window = { __ModuleLoader__: { load(definition) { captured = definition } } }
  await import('../client.js')
  if (captured === undefined) throw new Error('client bundle did not call window.__ModuleLoader__.load')
  return captured
}

/**
 * @param react - React stub; defaults to an inert object that supports the
 *   render path's hook calls well enough to execute component bodies.
 */
export async function loadClient(react) {
  const factory = await captureFactory()
  const React = react ?? {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
    useEffect: () => {},
    useId: () => ':test:',
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const ReactDOM = { createPortal: (node) => node }
  const require = (name) => (name === 'react' ? React : name === 'react-dom' ? ReactDOM : {})
  return factory.factory(require)
}

/** Beijing wall-clock instant as epoch ms. */
export function beijing(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) - 8 * 60 * 60 * 1000
}

/** Wrap a fixture node map in the stable store shape DSH's ChatSnapshot exposes. */
export function nodeStore(nodes) {
  const values = [...nodes.values()]
  return { values: () => values }
}

/** Build one Chat snapshot node map entry. */
export function chatNode(kind, data, location) {
  return { kind, data, ...(location === undefined ? {} : { location }) }
}

/** Depth-first search for rendered text fragments. */
export function renderedText(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) renderedText(child, out)
    return out
  }
  if (typeof node === 'object') {
    renderedText(node.children, out)
    if (node.props !== undefined && node.props.children !== undefined) renderedText(node.props.children, out)
  }
  return out
}