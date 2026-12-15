import assert from "node:assert/strict";
import { PROMPT_CODE_RE, normalizePromptCode, promptCodeProblem } from "../src/lib/promptCode.ts";

assert.equal(promptCodeProblem(""), "required");
assert.equal(promptCodeProblem("   "), "required");
assert.equal(promptCodeProblem("AK123"), "invalid");
assert.equal(promptCodeProblem("XX1243575"), "invalid");
assert.equal(promptCodeProblem("AK12435755"), "invalid");
assert.equal(promptCodeProblem("AK1243575"), null);
assert.equal(promptCodeProblem(" ak-124 3575 "), null);
assert.equal(normalizePromptCode(" ak-124 3575 "), "AK1243575");
assert.match("AK0000000", PROMPT_CODE_RE);
console.log("prompt-code web tests passed");
