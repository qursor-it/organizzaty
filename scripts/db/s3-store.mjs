// Client S3 minimo condiviso dagli script di amministrazione (reapply-deletions, platform-audit-prune).
// Stesse variabili dell'app: S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION, S3_FORCE_PATH_STYLE.
// Interfaccia: listKeys(prefix), get(key), delete(key).
export async function createS3Store(env = process.env) {
  const { S3Client, ListObjectsV2Command, GetObjectCommand, DeleteObjectCommand } = await import("@aws-sdk/client-s3");
  const need = (n) => {
    if (!env[n]) throw new Error(`Variabile mancante: ${n}`);
    return env[n];
  };
  const client = new S3Client({
    region: env.S3_REGION || "us-east-1",
    endpoint: need("S3_ENDPOINT"),
    credentials: { accessKeyId: need("S3_ACCESS_KEY_ID"), secretAccessKey: need("S3_SECRET_ACCESS_KEY") },
    forcePathStyle: env.S3_FORCE_PATH_STYLE !== "false",
  });
  const bucket = need("S3_BUCKET");
  return {
    async *listKeys(prefix) {
      let token;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of page.Contents ?? []) if (o.Key) yield o.Key;
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    },
    async get(key) {
      const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await r.Body.transformToByteArray());
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}
