import ast
import math
import operator

from scipy.integrate import solve_ivp


STATES = (
    "Время испарения",
    "Время ликвидации",
    "Площадь заражения",
    "Время подхода облака",
    "Пострадавшие от первичного облака",
    "Пострадавшие от вторичного облака",
    "Госпитализированные",
    "Поражённая техника",
    "Растворы для обеззараживания",
    "Силы и средства спасателей",
    "Эффективность оповещения",
)

FACTORS = (
    "Масштаб выброса",
    "Персонал на объекте",
    "Скорость ветра",
    "Температура воздуха",
    "Время до начала оповещения",
    "Численность населения",
    "Количество убежищ",
)

# The classroom cubic replaces the one-variable f4+ term from Table 1.
# Outflow rows store magnitudes; the balance equation applies the minus sign.
TERMS = (
    ("f1+", 1, 1, "X2 * F1^0.8", 0.0186),
    ("f1−", 1, -1, "X9 * X10 / (F3 * F4)", 0.01),
    ("f2+", 2, 1, "X3 * X7 * X8 * F1^0.8 / F5", 0.085),
    ("f2−", 2, -1, "X9 * X10", 0.95),
    ("f3+", 3, 1, "F1^0.8 * F3 * F4 / X1^2.9", -3.58e-6),
    ("f4+", 4, 1, "Z1 * X1^3 + Z2 * X1^2 + Z3 * X1 + Z4", 1),
    ("f4−", 4, -1, "F1^0.8 * F3 * F4", 0.0322),
    ("f5+", 5, 1, "F2 / X1^2.1", 0.0145),
    ("f6+", 6, 1, "X2 * F5 * F6", 0.002),
    ("f6−", 6, -1, "X4 / (X10 * X11 * F7)", 0.606),
    ("f7+", 7, 1, "(X5 + X6)^0.6 * X10", 0.95),
    ("f8+", 8, 1, "X3", 0.817),
    ("f8−", 8, -1, "X9 * X10", 0.42),
    ("f9+", 9, 1, "(X3 * X8)^0.2", 1.4),
    ("f10+", 10, 1, "sqrt(X3 * F6)", 0.052),
    ("f11+", 11, 1, "X10 * F7 / F6", 375.1),
    ("f11−", 11, -1, "1 / F5", 0.0018),
)

INITIAL = [0.56, 0.52, 0.43, 0.22, 0.10, 0.14, 0.0, 0.12, 0.14, 0.30, 0.40]
SCALES = [0.008, 1, 7e-6, 1, 0.10, 75, 0.45, 1, 1.5, 0.30, 650]
# Dimensionless time profiles for the classroom scenarios.
BASE_FACTORS = [
    "0.15 + 0.70*(1 - t)^3",
    "0.10 + 0.55*(1 - t)^3",
    "0.26 + 1.68*t*(1 - t)",
    "0.32 + 0.32*t^2",
    "0.20 + 0.10*(1 - t)^2",
    "0.24 + 0.55*(1 - t)^4",
    "0.62 - 0.30*(1 - t)^2",
]
STATE_NAMES = tuple(f"X{i}" for i in range(1, len(STATES) + 1))
FACTOR_NAMES = tuple(f"F{i}" for i in range(1, len(FACTORS) + 1))
Z_PARAMETERS = (
    {"name": "Z1", "value": 0.12, "min": 0.08, "max": 0.16},
    {"name": "Z2", "value": 0.12, "min": 0.08, "max": 0.16},
    {"name": "Z3", "value": 0.74, "min": 0.70, "max": 0.78},
    {"name": "Z4", "value": 0.03, "min": 0.02, "max": 0.04},
)
Z_NAMES = tuple(parameter["name"] for parameter in Z_PARAMETERS)
Z_DEFAULTS = [parameter["value"] for parameter in Z_PARAMETERS]
Z_ALIASES = {name.lower(): name for name in Z_NAMES}
TERM_VARIABLES = ("t", *STATE_NAMES, *FACTOR_NAMES, *Z_NAMES)
MAX_EXPRESSION_LENGTH = 180
SUBSCRIPT_DIGITS = str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789")

MODEL = {
    "states": STATES,
    "factors": FACTORS,
    "scales": SCALES,
    "expressionLimit": MAX_EXPRESSION_LENGTH,
    "zParameters": Z_PARAMETERS,
    "terms": [
        {"id": name, "state": state, "sign": sign, "expression": expression, "value": value}
        for name, state, sign, expression, value in TERMS
    ],
    "presets": {
        "early": {
            "initial": INITIAL,
            "factors": BASE_FACTORS,
        },
        "late": {
            "initial": INITIAL,
            "factors": BASE_FACTORS[:4] + ["0.70 + 0.10*(1 - t)^2"] + BASE_FACTORS[5:],
        },
        "fewerShelters": {
            "initial": INITIAL,
            "factors": BASE_FACTORS[:4] + [
                "0.45 + 0.10*(1 - t)^2", BASE_FACTORS[5], "0.30 - 0.04*(1 - t)^2"
            ],
        },
        "moreShelters": {
            "initial": INITIAL,
            "factors": BASE_FACTORS[:4] + [
                "0.45 + 0.10*(1 - t)^2", BASE_FACTORS[5], "0.85 - 0.20*(1 - t)^2"
            ],
        },
    },
}


def number_list(values, size, label):
    if not isinstance(values, list) or len(values) != size:
        raise ValueError(f"{label} — ожидается {size} значений.")
    return values


def numbers(values, size, label):
    values = number_list(values, size, label)
    try:
        if all(type(value) in (int, float) and math.isfinite(value) for value in values):
            return [float(value) for value in values]
    except OverflowError:
        pass
    raise ValueError(f"{label} — используйте конечные числа.")


BINARY_OPERATIONS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.Pow: math.pow,
}
UNARY_OPERATIONS = {ast.UAdd: operator.pos, ast.USub: operator.neg}
FUNCTIONS = {
    "sqrt": math.sqrt, "sin": math.sin, "cos": math.cos, "exp": math.exp,
    "log": math.log, "abs": abs,
}


def compile_expression(source, variables, label):
    if not isinstance(source, str) or not source.strip() or len(source) > MAX_EXPRESSION_LENGTH:
        raise ValueError(f"{label} — введите формулу до {MAX_EXPRESSION_LENGTH} символов.")
    try:
        expression = source.strip().translate(SUBSCRIPT_DIGITS).replace("−", "-").replace("^", "**")
        tree = ast.parse(expression, mode="eval")
    except (SyntaxError, ValueError) as error:
        raise ValueError(f"{label} — проверьте синтаксис формулы.") from error

    def build(node):
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            value = float(node.value)
            if math.isfinite(value):
                return lambda _: value
        if isinstance(node, ast.Name):
            name = Z_ALIASES.get(node.id, node.id)
            if name in variables:
                return operator.itemgetter(name)
        if isinstance(node, ast.BinOp) and type(node.op) in BINARY_OPERATIONS:
            operation = BINARY_OPERATIONS[type(node.op)]
            left, right = build(node.left), build(node.right)
            return lambda context: operation(left(context), right(context))
        if isinstance(node, ast.UnaryOp) and type(node.op) in UNARY_OPERATIONS:
            operation = UNARY_OPERATIONS[type(node.op)]
            operand = build(node.operand)
            return lambda context: operation(operand(context))
        if (
            isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
            and node.func.id in FUNCTIONS and len(node.args) == 1 and not node.keywords
        ):
            operation = FUNCTIONS[node.func.id]
            argument = build(node.args[0])
            return lambda context: operation(argument(context))
        raise ValueError(f"{label} — недопустимая операция или имя в формуле.")

    evaluate = build(tree.body)

    def checked(context):
        try:
            value = evaluate(context)
            if math.isfinite(value):
                return value
        except (ArithmeticError, ValueError):
            pass
        time = context["t"]
        raise RuntimeError(
            f"{label} — формула не определена при t = {time:.6g}. "
            "Проверьте делители, степени, корни и начальные условия."
        )

    return checked


def compile_factor(profile, name):
    if isinstance(profile, list):
        start, end = numbers(profile, 2, name)
        if not 0 <= start <= 1 or not 0 <= end <= 1:
            raise ValueError(f"{name} — значения линейного профиля должны быть от 0 до 1.")
        profile = f"{start!r} + ({end!r} - {start!r}) * t"
    return compile_expression(profile, ("t",), name)


def solve(data):
    if not isinstance(data, dict):
        raise ValueError("Передайте параметры сценария.")

    initial = numbers(data.get("initial"), len(STATES), "Начальные условия")
    if any(not 0 <= value <= 1 for value in initial):
        raise ValueError("Начальные условия — введите значения от 0 до 1.")
    scales = numbers(data.get("scales", SCALES), len(STATES), "Масштабы Xmax")
    if any(scale <= 0 for scale in scales):
        raise ValueError("Масштабы Xmax должны быть больше нуля.")
    profiles = number_list(data.get("factors"), len(FACTORS), "Внешние факторы")
    factors = [compile_factor(profile, name) for profile, name in zip(profiles, FACTOR_NAMES)]
    coefficients = numbers(data.get("coefficients"), len(TERMS), "Коэффициенты")
    z_values = dict(zip(Z_NAMES, numbers(data.get("z", Z_DEFAULTS), len(Z_NAMES), "Коэффициенты Z")))
    expressions = number_list(
        data.get("expressions", [term[3] for term in TERMS]), len(TERMS), "Зависимости модели"
    )
    influences = []
    for (name, state, sign, _, _), coefficient, expression in zip(TERMS, coefficients, expressions):
        evaluate = compile_expression(expression, TERM_VARIABLES, name)
        if coefficient != 0:
            influences.append((state - 1, sign * coefficient, evaluate))

    def factor_values(time):
        context = {"t": time}
        return [evaluate(context) for evaluate in factors]

    evaluations = 0

    def rates(time, state):
        nonlocal evaluations
        evaluations += 1
        if evaluations > 20_000:
            raise RuntimeError("Расчёт не сошёлся за допустимое число шагов. Проверьте формулы и масштабы.")
        context = {**z_values, "t": float(time)}
        context.update(zip(STATE_NAMES, map(float, state)))
        context.update(zip(FACTOR_NAMES, factor_values(float(time))))
        derivative = [0.0] * len(STATES)
        for index, coefficient, evaluate in influences:
            derivative[index] += coefficient * evaluate(context)
        rates_at_time = [change / scale for change, scale in zip(derivative, scales)]
        if not all(math.isfinite(value) for value in rates_at_time):
            raise RuntimeError("Скорость изменения вышла за численный диапазон. Проверьте коэффициенты и масштабы.")
        return rates_at_time

    times = [index / 100 for index in range(101)]
    factor_samples = [factor_values(time) for time in times]
    solution = solve_ivp(
        rates, (0, 1), initial, t_eval=times, max_step=0.01, rtol=1e-8, atol=1e-10
    )
    if not solution.success or not all(map(math.isfinite, solution.y.flat)):
        raise RuntimeError("Не удалось завершить расчёт с этими параметрами.")

    values = solution.y
    return {
        "times": times,
        "states": values.tolist(),
        "factors": [list(series) for series in zip(*factor_samples)],
        "quarters": [
            {"time": times[index], "values": values[:, index].tolist()}
            for index in (25, 50, 75, 100)
        ],
    }
