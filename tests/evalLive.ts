import { ai } from "../src/configs/configProvider";
import { evaluate } from "./evaluate";

if (!ai) throw new Error("Set AI_PROVIDER and AI_MODEL for live evaluation");
await evaluate(ai.modelId, ai.model).catch(() => {
    console.error("Evaluation failed. Review provider availability, output format and fixture expectations.");
    process.exitCode = 1;
});
