import { z } from "zod";
export const articleId = z.string().regex(/^[a-f0-9]{64}$/);
