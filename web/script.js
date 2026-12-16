const form = document.querySelector("#scenario-form");
const presetOptions = document.querySelector("#preset-options");
const calculateButton = document.querySelector("#calculate");
const randomizeZButton = document.querySelector("#randomize-z");
const statusMessage = document.querySelector("#status");
const results = document.querySelector("#results");
const stateFilter = document.querySelector("#state-filter");
const factorFilter = document.querySelector("#factor-filter");
const modelHelp = document.querySelector("#model-help");
const openModelHelp = document.querySelector("#open-model-help");
const comparisonPair = document.querySelector("#comparison-pair");
const comparisonFilter = document.querySelector("#comparison-filter");
const compareButton = document.querySelector("#compare-scenarios");
const comparisonPairs = {
  shelters: {
    presets: ["fewerShelters", "moreShelters"],
    labels: ["Мало убежищ", "Много убежищ"],
    note: "При t = 1 индекс F₇ равен 0,30 и 0,85 соответственно. Остальные профили совпадают.",
  },
  notification: {
    presets: ["early", "late"],
    labels: ["Раннее оповещение", "Позднее оповещение"],
    note: "При t = 1 индекс F₅ равен 0,20 и 0,70 соответственно. Остальные профили совпадают.",
  },
};
const browserRuntime = document.documentElement.dataset.runtime === "browser";
const calculator = createCalculatorAPI(browserRuntime);
const decimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const preciseDecimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 7 });
let model;
let result;
let comparison;
let stateDetails = [];
let inputsChanged = false;
let requestVersion = 0;

function formatNumber(value) {
  return decimal.format(value);
}

function formatValue(value) {
  if (value !== 0 && (Math.abs(value) < 1e-7 || Math.abs(value) >= 1e7)) {
    return value.toExponential(4);
  }
  return preciseDecimal.format(value);
}

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function subscript(number) {
  return String(number).replace(/\d/g, (digit) => "₀₁₂₃₄₅₆₇₈₉"[digit]);
}

function indexedFormula(formula) {
  return formula.replace(/\b([XFZz])(\d+)\b/g, (_, name, index) => name.toUpperCase() + subscript(index));
}

function formulaText(source) {
  const formula = element("code");
  for (const token of indexedFormula(source).split(/((?:\*\*|\^)[+-]?\d+(?:\.\d+)?|\*{1,2})/g)) {
    if (/^(?:\*\*|\^)[+-]?\d/.test(token)) {
      formula.append(element("sup", token.replace(/^(?:\*\*|\^)/, "").replace("-", "−")));
    } else {
      formula.append(token === "*" ? "×" : token.replaceAll("-", "−"));
    }
  }
  return formula;
}

function numberInput(name, { min, max } = {}) {
  const input = element("input");
  input.type = "number";
  input.name = name;
  if (min !== undefined) input.min = String(min);
  if (max !== undefined) input.max = String(max);
  input.step = "any";
  input.required = true;
  return input;
}

function formulaInput(name, helpId) {
  const input = element("input", undefined, "formula-input");
  input.type = "text";
  input.name = name;
  input.required = true;
  input.maxLength = model.expressionLimit;
  input.autocomplete = "off";
  input.autocapitalize = "off";
  input.spellcheck = false;
  input.setAttribute("aria-describedby", helpId);
  return input;
}

function addInputs() {
  const zFields = document.querySelector("#z-fields");
  model.zParameters.forEach(({ name, value }, index) => {
    const label = element("label", indexedFormula(name));
    const input = numberInput(`z-${index}`);
    input.value = value;
    label.append(input);
    zFields.append(label);
  });

  const initial = document.querySelector("#initial-fields");
  const scales = document.querySelector("#scale-fields");
  model.states.forEach((title, index) => {
    const name = `X${subscript(index + 1)} · ${title}`;
    const initialField = element("label", undefined, "field-row");
    initialField.append(element("span", name, "field-label"), numberInput(`state-${index}`, { min: 0, max: 1 }));
    initial.append(initialField);
    const scaleField = element("label", undefined, "field-row");
    scaleField.append(element("span", name, "field-label"), numberInput(`scale-${index}`, { min: Number.MIN_VALUE }));
    scales.append(scaleField);
  });

  const factors = document.querySelector("#factor-fields");
  model.factors.forEach((title, index) => {
    const label = element("label", undefined, "formula-field");
    label.append(element("span", `F${subscript(index + 1)} · ${title}`, "field-label"), formulaInput(`factor-${index}`, "factor-help"));
    factors.append(label);
  });

  const coefficients = document.querySelector("#coefficient-fields");
  model.terms.forEach(({ id }, index) => {
    const group = element("fieldset", undefined, "term-field");
    const coefficient = element("label", "Коэффициент", "field-row");
    coefficient.append(numberInput(`coefficient-${index}`));
    const formula = element("label", "Выражение", "formula-field");
    formula.append(formulaInput(`expression-${index}`, "term-help"));
    const name = id.replace(/\d+/g, subscript).replace("+", "⁺").replace("−", "⁻");
    group.append(element("legend", name), coefficient, formula);
    coefficients.append(group);
  });
}

function setOptions(select, titles, prefix, allLabel) {
  if (allLabel) select.append(new Option(allLabel, "all"));
  titles.forEach((title, index) => {
    select.append(new Option(`${prefix}${subscript(index + 1)} · ${title}`, index));
  });
}

function applyPreset() {
  const { initial, factors } = model.presets[form.elements.preset.value];
  initial.forEach((value, index) => {
    form.elements[`state-${index}`].value = value;
    form.elements[`scale-${index}`].value = model.scales[index];
  });
  factors.forEach((profile, index) => {
    form.elements[`factor-${index}`].value = profile;
  });
  model.terms.forEach(({ value, expression }, index) => {
    form.elements[`coefficient-${index}`].value = value;
    form.elements[`expression-${index}`].value = indexedFormula(expression);
  });
}

function scenarioData() {
  const number = (name) => form.elements[name].valueAsNumber;
  const formula = (name) => form.elements[name].value.trim();
  return {
    initial: model.states.map((_, index) => number(`state-${index}`)),
    scales: model.states.map((_, index) => number(`scale-${index}`)),
    factors: model.factors.map((_, index) => formula(`factor-${index}`)),
    z: model.zParameters.map((_, index) => number(`z-${index}`)),
    coefficients: model.terms.map((_, index) => number(`coefficient-${index}`)),
    expressions: model.terms.map((_, index) => formula(`expression-${index}`)),
  };
}

function setStatus(message, error = false) {
  statusMessage.textContent = message;
  statusMessage.toggleAttribute("data-error", error);
}

function renderLineChart(values, titles, prefix, filter, chartId, legendId) {
  const labels = titles.map((title, index) => `${prefix}${subscript(index + 1)} · ${title}`);
  const indices = filter.value === "all"
    ? titles.map((_, index) => index)
    : [Number(filter.value)];
  drawLineChart(document.querySelector(chartId), result.times, values, indices, labels);
  const legend = document.querySelector(legendId);
  legend.replaceChildren(...indices.map((index) => {
    const item = element("li");
    const swatch = element("span", undefined, "swatch");
    swatch.style.backgroundColor = chartColors[index];
    item.append(swatch, labels[index]);
    return item;
  }));
}

function renderCharts() {
  if (!result) return;
  renderLineChart(result.states, model.states, "X", stateFilter, "#state-chart", "#state-legend");
  renderLineChart(result.factors, model.factors, "F", factorFilter, "#factor-chart", "#factor-legend");
  stateDetails.forEach(({ trajectory, residual, values, deviations, range, label }) => {
    drawLineChart(trajectory, result.times, [values], [0], [`${label}(t)`], {
      reference: [values[0], values.at(-1)],
    });
    if (residual) {
      drawLineChart(residual, result.times, [deviations], [0], [`Δ${label}(t)`], {
        range, reference: [0, 0], yLabel: "Отклонение от прямой",
      });
    }
  });
  const quarterRange = chartRange(result.quarters.map(({ values }) => values));
  document.querySelector("#quarter-scale").textContent =
    `Единая шкала от ${formatValue(quarterRange.min)} до ${formatValue(quarterRange.max)}`;
  document.querySelectorAll("#quarters canvas").forEach((canvas, index) => {
    const { time, values } = result.quarters[index];
    drawRadarChart(canvas, values, time, model.states, quarterRange);
  });
  if (comparison) renderComparison();
}

function buildStateDetails() {
  const cards = [];
  stateDetails = result.states.map((values, index) => {
    const label = `X${subscript(index + 1)}`;
    const name = `${label} · ${model.states[index]}`;
    const card = element("article", undefined, "state-detail");
    const heading = element("div", undefined, "state-detail-heading");
    const plots = element("div", undefined, "state-detail-plots");

    function addChart(description) {
      const plot = element("div", undefined, "plot");
      const canvas = element("canvas", undefined, "line-chart compact-chart");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `${name}. ${description}`);
      canvas.setAttribute("aria-describedby", "line-keys");
      canvas.tabIndex = 0;
      plot.append(canvas);
      plots.append(plot);
      return canvas;
    }

    const initial = values[0];
    const final = values.at(-1);
    const deviations = values.map((value, sample) => {
      const time = result.times[sample];
      const chord = initial === final ? initial : initial * (1 - time) + final * time;
      return value - chord;
    });
    const maxDeviation = Math.max(...deviations.map(Math.abs));
    const finite = Number.isFinite(maxDeviation);
    const magnitude = maxDeviation === 0 ? 1 : Math.min(Number.MAX_VALUE, maxDeviation * 1.12);
    const formatted = maxDeviation > 0 && maxDeviation < 1e-4
      ? maxDeviation.toExponential(3).replace(".", ",")
      : formatValue(maxDeviation);
    heading.append(
      element("h3", name),
      element("p", finite ? `Макс. |Δ${label}| = ${formatted}` : "Отклонение выходит за числовой диапазон.", "section-note"),
    );
    const trajectory = addChart("Динамика и прямая между концами");
    const residual = finite ? addChart("Отклонение от прямой") : undefined;
    card.append(heading, plots);
    cards.push(card);
    return { trajectory, residual, values, deviations, label, range: { min: -magnitude, max: magnitude } };
  });
  document.querySelector("#state-details").replaceChildren(...cards);
}

function renderComparison() {
  const { presets, labels, note } = comparisonPairs[comparisonPair.value];
  const index = Number(comparisonFilter.value);
  const [first, second] = presets.map((preset) => comparison[preset]);
  const values = [first.states[index], second.states[index]];
  const [firstEnd, secondEnd] = values.map((series) => series.at(-1));

  document.querySelector("#comparison-note").textContent = `${note} В обоих сценариях взяты стандартные Z.`;
  const indicator = `X${subscript(index + 1)} · ${model.states[index]}`;
  document.querySelector("#comparison-indicator").textContent = indicator;
  document.querySelector("#comparison-first-label").textContent = `${labels[0]} при t = 1`;
  document.querySelector("#comparison-second-label").textContent = `${labels[1]} при t = 1`;
  document.querySelector("#comparison-first").textContent = formatValue(firstEnd);
  document.querySelector("#comparison-second").textContent = formatValue(secondEnd);
  document.querySelector("#comparison-delta").textContent = formatValue(secondEnd - firstEnd);
  const canvas = document.querySelector("#comparison-chart");
  canvas.setAttribute("aria-label", `${indicator}. ${labels.join(" и ")}`);
  drawLineChart(
    canvas, first.times, values, [0, 1], labels, { dashedIndex: 1 },
  );
  document.querySelector("#comparison-legend").replaceChildren(...labels.map((label, index) => {
    const item = element("li");
    const swatch = element("span", undefined, index === 1 ? "swatch swatch-dashed" : "swatch");
    swatch.style.color = chartColors[index];
    if (index === 0) swatch.style.backgroundColor = chartColors[index];
    item.append(swatch, label);
    return item;
  }));
}

async function compareScenarios() {
  document.querySelector("#comparison").hidden = false;
  document.querySelector("#comparison-title").focus();
  if (comparison) return;

  const status = document.querySelector("#comparison-status");
  compareButton.disabled = true;
  status.textContent = "Считаем обе пары сценариев…";
  try {
    const coefficients = model.terms.map(({ value }) => value);
    const presets = Object.values(comparisonPairs).flatMap(({ presets }) => presets);
    const computed = await Promise.all(presets.map(async (preset) => [
      preset, await calculator.calculate({ ...model.presets[preset], coefficients }),
    ]));
    comparison = Object.fromEntries(computed);
    document.querySelector("#comparison-content").hidden = false;
    renderComparison();
    status.textContent = "";
  } catch (error) {
    status.textContent = `Сравнение не рассчитано. ${error.message}`;
  } finally {
    compareButton.disabled = false;
  }
}

function renderEquations({ coefficients, expressions, factors, scales, z }) {
  const zByName = new Map(model.zParameters.map(({ name }, index) => [indexedFormula(name), z[index]]));
  document.querySelector("#z-used").textContent = Array.from(zByName, ([name, value]) => `${name} = ${formatValue(value)}`).join(", ");

  const termsByState = model.states.map(() => []);
  model.terms.forEach(({ state, sign }, index) => {
    const coefficient = sign * coefficients[index];
    if (coefficient === 0) return;
    const expression = indexedFormula(expressions[index]).replace(/\b[Zz][₁₂₃₄](?![\w₀-₉])/g, (variable) => {
      const value = zByName.get(variable.toUpperCase());
      return value < 0 ? `(${value})` : String(value);
    });
    termsByState[state - 1].push({ coefficient, expression });
  });
  document.querySelector("#model-equations").replaceChildren(...termsByState.map((terms, index) => {
    const sum = terms.map(({ coefficient, expression }, termIndex) => {
      const sign = coefficient < 0 ? (termIndex === 0 ? "−" : " − ") : (termIndex === 0 ? "" : " + ");
      const multiplier = Math.abs(coefficient) === 1 ? "" : `${Math.abs(coefficient)} * `;
      return `${sign}${multiplier}(${expression})`;
    }).join("") || "0";
    const item = element("li");
    const rate = scales[index] === 1 ? sum : `[${sum}] / ${scales[index]}`;
    item.append(formulaText(`dX${subscript(index + 1)}(t)/dt = ${rate}`));
    return item;
  }));
  document.querySelector("#factor-profiles").replaceChildren(...factors.map((profile, index) => {
    const item = element("li");
    item.append(formulaText(`F${subscript(index + 1)}(t) = ${profile}`));
    return item;
  }));
}

function renderResults(parameters) {
  const last = result.quarters.at(-1).values;
  document.querySelector("#metrics").replaceChildren(...[2, 5, 6].map((index) => {
    const metric = element("div", undefined, "metric");
    metric.append(element("strong", formatValue(last[index])), element("span", model.states[index]));
    return metric;
  }));

  document.querySelector("#quarters").replaceChildren(...result.quarters.map(({ time }, index) => {
    const name = `${index + 1}-я четверть · t = ${formatNumber(time)}`;
    const figure = element("figure", undefined, "quarter");
    const plot = element("div", undefined, "plot");
    const canvas = element("canvas");
    canvas.setAttribute("role", "img");
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", `Лепестковая диаграмма. ${name}`);
    canvas.setAttribute("aria-describedby", "radar-keys");
    plot.append(canvas);
    figure.append(element("figcaption", name), plot);
    return figure;
  }));

  const table = element("table");
  const header = table.createTHead().insertRow();
  for (const title of ["Показатель", ...result.quarters.map(({ time }) => formatNumber(time))]) {
    const cell = element("th", title);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  model.states.forEach((title, index) => {
    const row = body.insertRow();
    const label = element("th", `X${subscript(index + 1)} · ${title}`);
    label.scope = "row";
    row.append(label);
    result.quarters.forEach(({ values }) => {
      row.insertCell().textContent = formatValue(values[index]);
    });
  });
  document.querySelector("#quarter-table").replaceChildren(table);

  results.hidden = false;
  document.querySelector("#result-nav").hidden = false;
  buildStateDetails();
  renderEquations(parameters);
  renderCharts();
}

async function calculate(event) {
  event?.preventDefault();
  if (!model || !form.reportValidity()) return;

  const version = ++requestVersion;
  calculateButton.disabled = true;
  randomizeZButton.disabled = true;
  inputsChanged = false;
  setStatus("Считаем…");
  try {
    const parameters = scenarioData();
    const data = await calculator.calculate(parameters);
    if (version !== requestVersion) return;
    result = data;
    renderResults(parameters);
    setStatus(inputsChanged ? "Параметры изменились. Рассчитайте заново." : "Расчёт готов.");
  } catch (error) {
    if (version !== requestVersion) return;
    const message = error instanceof TypeError
      ? "Проверьте, запущен ли Python-сервер, и повторите расчёт."
      : error.message;
    setStatus(`Ошибка расчёта. ${message}`, true);
  } finally {
    if (version === requestVersion) {
      calculateButton.disabled = false;
      randomizeZButton.disabled = false;
    }
  }
}

async function start() {
  if (browserRuntime) setStatus("Загружаем Python и SciPy для расчёта в браузере…");
  try {
    model = await calculator.model();
    addInputs();
    for (const [prefix, titles, id] of [
      ["X", model.states, "#help-states"],
      ["F", model.factors, "#help-factors"],
    ]) {
      document.querySelector(id).replaceChildren(...titles.map((title, index) =>
        element("li", `${prefix}${subscript(index + 1)} — ${title}`)
      ));
    }
    document.querySelector("#model-glossary").hidden = false;
    setOptions(stateFilter, model.states, "X", "Все показатели");
    setOptions(factorFilter, model.factors, "F", "Все факторы");
    setOptions(comparisonFilter, model.states, "X");
    comparisonFilter.value = String(model.states.length - 1);
    applyPreset();
    presetOptions.disabled = false;
    await calculate();
  } catch (error) {
    const message = browserRuntime
      ? error.message
      : "Не удалось загрузить модель. Проверьте запуск сервера и обновите страницу.";
    setStatus(message, true);
  }
}

form.addEventListener("submit", calculate);
randomizeZButton.addEventListener("click", () => {
  model.zParameters.forEach(({ min, max }, index) => {
    const start = Math.round(min * 1000);
    const end = Math.round(max * 1000);
    form.elements[`z-${index}`].value = (start + Math.floor(Math.random() * (end - start + 1))) / 1000;
  });
  calculate();
});
form.addEventListener("invalid", (event) => {
  const section = event.target.closest("details");
  if (section) section.open = true;
}, true);
form.addEventListener("input", (event) => {
  if (event.target.matches("input:not([type=radio])")) {
    inputsChanged = true;
    if (!calculateButton.disabled) setStatus("Параметры изменились. Рассчитайте заново.");
  }
});
presetOptions.addEventListener("change", () => {
  applyPreset();
  calculate();
});
stateFilter.addEventListener("change", renderCharts);
factorFilter.addEventListener("change", renderCharts);
openModelHelp.addEventListener("click", () => modelHelp.showModal());
modelHelp.addEventListener("close", () => openModelHelp.focus());
compareButton.addEventListener("click", compareScenarios);
comparisonPair.addEventListener("change", renderComparison);
comparisonFilter.addEventListener("change", renderComparison);
window.addEventListener("resize", renderCharts);
document.querySelector("#print-results").addEventListener("click", () => window.print());
window.addEventListener("beforeprint", () => {
  printingCharts = true;
  renderCharts();
});
window.addEventListener("afterprint", () => {
  printingCharts = false;
  renderCharts();
});
start();
