const pyodideURL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
let dispatch;

async function loadCalculator() {
  const [module, source] = await Promise.all([
    import(`${pyodideURL}pyodide.mjs`),
    fetch("./model.py"),
  ]);
  if (!source.ok) throw new Error("Missing model.py");

  const pyodide = await module.loadPyodide({ indexURL: pyodideURL });
  await pyodide.loadPackage("scipy");
  pyodide.FS.writeFile("calculator_model.py", await source.text());
  pyodide.runPython(`
import json
from calculator_model import MODEL, solve

def dispatch_calculator(action, parameters):
    try:
        if action == "model":
            result = MODEL
        elif action == "calculate":
            result = solve(json.loads(parameters))
        else:
            raise ValueError("Неизвестный запрос калькулятора.")
        return json.dumps({"result": result}, allow_nan=False)
    except (ValueError, RuntimeError) as error:
        return json.dumps({"error": str(error)})
`);
  return pyodide.globals.get("dispatch_calculator");
}

self.onmessage = async ({ data: { id, action, parameters } }) => {
  dispatch ??= loadCalculator();
  try {
    const calculate = await dispatch;
    const response = JSON.parse(calculate(action, JSON.stringify(parameters ?? null)));
    self.postMessage({ id, ...response });
  } catch (error) {
    console.error(error);
    self.postMessage({ id, error: "Не удалось загрузить Python и SciPy. Проверьте подключение и обновите страницу." });
  }
};
