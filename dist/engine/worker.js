// Web Worker running the Python engine in Pyodide. tools/build.py prepends
// `const source = {...}` with the .py files. Only data crosses this boundary.
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.28.0/full/';
let initialized;

async function boot() {
  importScripts(PYODIDE + 'pyodide.js');
  const py = await loadPyodide({ indexURL: PYODIDE });
  try {
    // Needed only for endgame detection; everything else works without it.
    await py.loadPackage('micropip');
    await py.pyimport('micropip').install('chess==2.0.0');
  } catch (error) {
    console.warn('python-chess is unavailable', error);
  }
  const pkg = '/home/pyodide/dist/engine';
  py.FS.mkdirTree(pkg);
  py.FS.writeFile('/home/pyodide/dist/__init__.py', '');
  py.FS.writeFile(pkg + '/__init__.py', '');
  for (const [name, body] of Object.entries(source)) py.FS.writeFile(pkg + '/' + name, body);
  return py.runPython('from dist.engine.browser import call_engine\ncall_engine');
}

self.onmessage = async ({ data: { id, method, args } }) => {
  let stage = 'pythonLoad';
  try {
    initialized ??= boot().catch((error) => {
      initialized = null;
      throw error;
    });
    const call = await initialized;
    stage = 'engine';
    const result = method === 'ready' ? { value: true } : JSON.parse(call(method, JSON.stringify(args)));
    self.postMessage({ id, ...result });
  } catch (error) {
    console.error(error);
    self.postMessage({ id, error: String(error?.message || error), code: stage });
  }
};
