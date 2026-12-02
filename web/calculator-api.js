function createCalculatorAPI(useBrowser) {
  let worker;
  let sequence = 0;
  const pending = new Map();

  function getWorker() {
    if (worker) return worker;

    worker = new Worker("./calculator-worker.js", { type: "module" });
    worker.onmessage = ({ data: { id, result, error } }) => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
    };
    worker.onerror = () => {
      worker.terminate();
      worker = undefined;
      for (const { reject } of pending.values()) {
        reject(new Error("Не удалось запустить расчёт в браузере."));
      }
      pending.clear();
    };
    return worker;
  }

  async function request(action, parameters) {
    if (useBrowser) {
      const runtime = getWorker();
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        runtime.postMessage({ id, action, parameters });
      });
    }

    const options = action === "calculate" ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parameters),
    } : undefined;
    const response = await fetch(`./api/${action}`, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Сервер отклонил запрос.");
    return data;
  }

  return {
    model: () => request("model"),
    calculate: (parameters) => request("calculate", parameters),
  };
}
