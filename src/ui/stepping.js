// Spinner steps that follow the value: a number box whose values run from hundredths to tens steps by 0.01 below 1,
// by 0.1 from 1 to 10 and by 1 above (0.15 ↑ 0.16, 1 ↑ 1.1, and 1 ↓ 0.99), where a single step attribute would
// make 0.15 ↑ 1.15 (step 'any' steps by 1) or 50 ↑ 50.01.
//
// A number input has one step, and the spinner's buttons cannot be told apart from where the pointer is (they are
// smaller than the box), so while a key or the pointer is down the input steps by the finest step, the direction
// is read from the value's move, and the value is then set to the one the rule gives. Otherwise the step is 'any',
// so a typed 0.155 is no step mismatch. The rule is pure (nextValue) and tested in Node; adaptiveSteps touches the
// DOM only when called.

// [below this value, step by this] in order: hundredths below 1, tenths below 10, then whole numbers
export const DECADE_STEPS = Object.freeze([[1, 0.01], [10, 0.1], [Infinity, 1]]);
const DIGITS = 10; // decimals a stepped value is rounded to, so that 0.15 + 0.01 is 0.16 and not 0.16000000000000003
const ON_GRID = 1e-9; // in steps: a value this near a multiple of the step is on it

/**
 * The value one spinner step up or down from v: to the next multiple of the step that holds there (going up, the
 * step at v; going down, the step just below v, so that 1 ↓ 0.99), within [lo, hi].
 *
 * @param {number} v
 * @param {boolean} up
 * @param {ReadonlyArray<[number, number]>} [steps]  [below this value, this step], increasing; DECADE_STEPS without
 * @param {number} [lo]
 * @param {number} [hi]
 * @returns {number}
 */
export function nextValue(v, up, steps = DECADE_STEPS, lo = -Infinity, hi = Infinity) {
    const [, size] = steps.find(([below]) => (up ? v < below : v <= below)) ?? steps[steps.length - 1];
    const k = up ? Math.floor(v / size + ON_GRID) + 1 : Math.ceil(v / size - ON_GRID) - 1;
    return Number(Math.min(hi, Math.max(lo, k * size)).toFixed(DIGITS));
}

/**
 * Makes a number input's spinner and arrow keys step by a rule (nextValue's) in place of its step attribute. Call it
 * before adding the input's own 'input' listener: this one sets the stepped value first, and that one reads it.
 *
 * @param {HTMLInputElement} input
 * @param {(v: number, up: boolean) => number} next  the value one step up or down from v
 * @param {object} [opts]
 * @param {number} [opts.fine]   the finest step of the rule (0.01 unless given), which the browser steps by
 * @param {number} [opts.blank]  the value an empty box stands for (a placeholder's), stepped from
 * @returns {HTMLInputElement}  the input
 */
export function adaptiveSteps(input, next, { fine = DECADE_STEPS[0][1], blank = NaN } = {}) {
    let stepping = false;
    let before = NaN; // the value the step is taken from
    let raw = NaN; // the box's value then (NaN if empty), against which the browser's move is read
    const start = () => {
        stepping = true;
        raw = input.valueAsNumber;
        before = Number.isFinite(raw) ? raw : blank;
        input.step = String(fine);
    };
    const stop = () => {
        stepping = false;
        input.step = 'any';
    };
    input.step = 'any';
    input.addEventListener('keydown', e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
            start();
    });
    input.addEventListener('keyup', stop);
    input.addEventListener('pointerdown', start);
    input.addEventListener('pointerup', stop);
    input.addEventListener('pointercancel', stop);
    input.addEventListener('blur', stop);
    input.addEventListener('input', () => {
        const v = input.valueAsNumber;
        if (!stepping || !Number.isFinite(v) || !Number.isFinite(before))
            return;
        // from an empty box the browser starts at min (or 0): the move is read against that
        const from = Number.isFinite(raw) ? raw : Number(input.min || 0);
        if (v === from)
            return;
        const stepped = next(before, v > from);
        input.value = String(stepped);
        before = stepped;
        raw = stepped;
    });
    return input;
}
