import { clientInfo, requireCustomer } from "@/server/auth";
import { MAX_IMAGE_BYTES } from "@/server/blog/media";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { submitCryptoProof } from "@/server/payments/crypto/payments";

/**
 * Submit payment proof (multipart: `txid` and `screenshot`). Accepted once. The screenshot must really be a JPEG,
 * PNG or WebP of at most 5 MB; the file name and declared type are never trusted. It's stored privately.
 */
export const POST = route<{ params: Promise<{ ref: string }> }>(
  async (request, { params }) => {
    assertSameOrigin(request);
    const actor = await requireCustomer();
    if (!(request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) throw new AppError("VALIDATION_FAILED", "Add your transaction hash and a screenshot.", { details: { field: "screenshot" } });
    const form = await request.formData().catch(() => null);
    const file = form?.get("screenshot");
    const txid = form?.get("txid");
    if (!(file instanceof File)) throw new AppError("VALIDATION_FAILED", "Add a screenshot of the payment from your wallet or exchange.", { details: { field: "screenshot" } });
    if (file.size > MAX_IMAGE_BYTES) throw new AppError("VALIDATION_FAILED", "Screenshots can be up to 5 MB.", { details: { field: "screenshot" } });
    const payment = await submitCryptoProof(getDb(), actor, (await params).ref, { txid: typeof txid === "string" ? txid : "" }, Buffer.from(await file.arrayBuffer()), await clientInfo());
    return privateJson({ payment });
  },
  { maxBodyBytes: MAX_IMAGE_BYTES + 64 * 1024 },
);
