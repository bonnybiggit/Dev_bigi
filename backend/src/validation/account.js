import { z } from "zod";
export const newAccountInput=z.object({name:z.string().trim().min(2).max(120),email:z.string().trim().email().max(254).transform(v=>v.toLowerCase()),password:z.string().min(12).max(72).refine(v=>Buffer.byteLength(v,"utf8")<=72,"Password exceeds 72 UTF-8 bytes")}).strict();
