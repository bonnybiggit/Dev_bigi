import { z } from "zod";
import { newAccountInput } from "./account.js";
import { profileInput } from "./academic.js";
import { validateLocation } from "./location.js";

export const registrationInput = z
  .object({
    account: newAccountInput,
    school: z
      .object({
        ...profileInput.shape,
        address: profileInput.shape.address.default(""),
        phone: profileInput.shape.phone.default(""),
        email: profileInput.shape.email.default(""),
        logoUrl: z.literal("").default(""),
      })
      .strict()
      .superRefine(validateLocation),
    licenseChoice: z.enum(["trial", "owner"]).default("trial"),
    installationId: z.uuid().optional(),
  })
  .strict();
export const registrationProof = z
  .object({
    registrationId: z.uuid(),
    challengeId: z.uuid(),
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();
