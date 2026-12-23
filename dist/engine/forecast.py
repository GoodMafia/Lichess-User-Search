"""Regularized three-outcome logistic regression with a chronological holdout."""

from dataclasses import dataclass
from math import exp, log, log1p
from statistics import median

from .schema import COLORS, RESULTS, number, mapping

REGULARIZATION = 0.025
MIN_TRAIN = 60
MIN_TEST = 15
DRAW_PRIOR = 0.07


def _bounded(value, default, minimum, maximum):
    if number(value, -1e9, 1e9) is None:
        return default
    return max(minimum, min(value, maximum))


def model_features(context, extended=True):
    rating = _bounded(context.get("rating"), 1500, 1, 5000)
    opponent = _bounded(context.get("opponentRating"), rating, 1, 5000)
    diff = _bounded((rating - opponent) / 400, 0, -3, 3)
    color = 1 if context.get("color") == "white" else -1
    values = [1, diff, color]
    if extended:
        streak = _bounded(context.get("streak"), 0, -5, 5) / 5
        session = log1p(_bounded(context.get("session"), 1, 1, 25) - 1) / log(25)
        rest = log1p(_bounded(context.get("rest"), 30, 0, 1440)) / log1p(1440)
        form = 2 * _bounded(context.get("form"), 0.5, 0, 1) - 1
        values.extend((streak, session, rest, form))
    return values


def _softmax(logits):
    highest = max(logits)
    weights = [exp(logit - highest) for logit in logits]
    total = sum(weights)
    return [weight / total for weight in weights]


def _probabilities(features, weights):
    return _softmax([sum(weight * value for weight, value in zip(row, features)) for row in weights])


def _objective(weights, examples):
    """Unweighted multiclass log-loss plus L2 penalty on slopes."""
    gradient = [[0.0] * len(weights[0]) for _ in RESULTS]
    loss = 0.0
    for features, observed in examples:
        probs = _probabilities(features, weights)
        loss -= log(max(probs[observed], 1e-15))
        for index, prob in enumerate(probs):
            error = prob - (index == observed)
            for column, value in enumerate(features):
                gradient[index][column] += error * value
    loss /= len(examples)
    for index, row in enumerate(weights):
        for column, weight in enumerate(row):
            gradient[index][column] /= len(examples)
            if column:
                loss += 0.5 * REGULARIZATION * weight * weight
                gradient[index][column] += REGULARIZATION * weight
    return loss, gradient


def _train(rows, extended):
    examples = [(model_features(context, extended), outcome) for context, outcome, _ in rows]
    size = len(examples[0][0])
    counts = [sum(outcome == index for _, outcome in examples) for index in range(len(RESULTS))]
    # One neutral pseudo-observation per outcome keeps a finite intercept for
    # drawless data. It affects fitting only, never the holdout metrics.
    examples.extend(([1] + [0] * (size - 1), index) for index in range(len(RESULTS)))
    weights = [[log(count + 1)] + [0.0] * (size - 1) for count in counts]

    loss, gradient = _objective(weights, examples)
    for _ in range(100):
        slope = sum(value * value for row in gradient for value in row)
        if slope < 1e-12:
            break
        step = 4.0
        while step >= 0.001:
            candidate = [
                [weight - step * delta for weight, delta in zip(row, grad)]
                for row, grad in zip(weights, gradient)
            ]
            next_loss, next_gradient = _objective(candidate, examples)
            if next_loss <= loss - 0.0001 * step * slope:
                weights, loss, gradient = candidate, next_loss, next_gradient
                break
            step /= 2
        else:
            break
    return weights


def score_probabilities(observed, probabilities):
    """Average log loss and multiclass Brier score for a shared class order."""
    log_loss = 0.0
    squared_error = 0.0
    for outcome, prediction in zip(observed, probabilities, strict=True):
        log_loss -= log(max(prediction[outcome], 1e-15))
        squared_error += sum(
            (probability - (index == outcome)) ** 2
            for index, probability in enumerate(prediction)
        )
    return {"logLoss": log_loss / len(observed), "brier": squared_error / len(observed)}


def _scores(rows, extended, weights):
    outcomes = [outcome for _, outcome, _ in rows]
    probabilities = [
        _probabilities(model_features(context, extended), weights)
        for context, _, _ in rows
    ]
    return score_probabilities(outcomes, probabilities)


def _fallback(context):
    """Elo-style relative win/loss odds with a symmetric neutral draw prior."""
    _, diff, color = model_features(context, False)
    strength = log(10) * (diff + color * 25 / 400) / 2
    draw_weight = 2 * DRAW_PRIOR / (1 - DRAW_PRIOR)
    return _softmax((strength, log(draw_weight), -strength))


def expected_win(rating, opponent_rating, color):
    if rating is None or opponent_rating is None:
        return None
    return _fallback({"rating": rating, "opponentRating": opponent_rating, "color": color})[0]


@dataclass(slots=True)
class ChronologicalSplit:
    train: list
    test: list
    purged: int
    typical_rest: float


def prepare_split(games, contexts):
    """Return rated observations split and transformed without using future labels."""
    rows = [
        (context, RESULTS.index(game.result), game)
        for game, context in zip(games, contexts)
        if (game.rating is not None and game.opponent_rating is not None and context["hasStartTime"]
            and game.raw.get("rated") is not False)
    ]
    split = len(rows) * 4 // 5
    test = rows[split:]
    cutoff = test[0][2].start if test else None

    # A long-running training game can finish after the first holdout game
    # starts. Its label would not have been available at the split date.
    def finished_before_cutoff(game):
        if game.end is not None:
            return game.end < cutoff
        return game.speed not in (None, "correspondence") and game.start < cutoff

    train = [row for row in rows[:split] if finished_before_cutoff(row[2])] if cutoff is not None else []
    purged = split - len(train)

    # Imputation is learned from training data only and serialized for predict.
    observed_rest = [context["rest"] for context, _, _ in train if context["rest"] is not None]
    typical_rest = median(observed_rest) if observed_rest else 30
    train = [(dict(context, rest=typical_rest) if context["rest"] is None else context, outcome, game)
             for context, outcome, game in train]
    test = [(dict(context, rest=typical_rest) if context["rest"] is None else context, outcome, game)
            for context, outcome, game in test]
    return ChronologicalSplit(train, test, purged, typical_rest)


def fit_model(games, contexts, defaults):
    split = prepare_split(games, contexts)
    train, test = split.train, split.test
    model = {
        "trained": False, "trainN": len(train), "testN": len(test),
        "baseline": None, "extended": None, "defaults": defaults,
        "purgedN": split.purged,
    }
    observed = [outcome for _, outcome, _ in train]
    if len(train) < MIN_TRAIN or len(test) < MIN_TEST or observed.count(0) < 5 or observed.count(2) < 5:
        return model

    basic = _train(train, False)
    full = _train(train, True)
    baseline, extended = _scores(test, False, basic), _scores(test, True, full)
    # Form and streaks are used only if they lowered the holdout error; the
    # other weights are padded with zeros to the same shape for predict().
    # Because the holdout makes this choice, its error is slightly optimistic.
    better = extended["logLoss"] < baseline["logLoss"]
    model.update(
        trained=True,
        baseline=baseline,
        extended=extended,
        used="extended" if better else "baseline",
        coefficients=full,
        baselineCoefficients=[row + [0.0] * (len(full[0]) - len(row)) for row in basic],
        typicalRest=split.typical_rest,
    )
    return model


def predict(model, options):
    """Return a JSON-compatible win/draw/loss distribution for pre-game inputs."""
    model, options = mapping(model), mapping(options)
    context = mapping(model.get("defaults")).copy()
    for key in ("rating", "opponentRating", "streak", "session", "rest", "form"):
        if number(options.get(key), -1e9, 1e9) is not None:
            context[key] = options[key]
    if options.get("color") in COLORS:
        context["color"] = options["color"]
    if context.get("color") not in COLORS:
        context["color"] = "white"
    if context.get("rest") is None:
        context["rest"] = model.get("typicalRest")

    weights = model.get("baselineCoefficients" if model.get("used") == "baseline" else "coefficients")
    valid_weights = (
        isinstance(weights, list) and len(weights) == len(RESULTS)
        and all(isinstance(row, list) and len(row) == 7
                and all(number(value, -1000, 1000) is not None for value in row) for row in weights)
    )
    probabilities = (
        _probabilities(model_features(context), weights)
        if model.get("trained") is True and valid_weights else _fallback(context)
    )
    return dict(zip(RESULTS, probabilities))
