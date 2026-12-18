import { randomUUID } from "node:crypto";
import { AwsV4Signer } from "aws4fetch";
import type { S3Settings } from "../src/media/s3.js";

/**
 * Serviço compatível com S3 dos testes (#448): o serviço s3 do compose.dev.yaml,
 * com as credenciais fictícias de TEST_S3_*. Cada teste usa um prefixo próprio
 * no mesmo bucket, como duas instalações que dividem um bucket.
 */

export const TEST_S3_BUCKET = "imobiliaria-aberta-teste";
export const TEST_S3_REGION = "us-east-1";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name} (veja o serviço s3 do compose.dev.yaml).`);
  return value;
}

/** Configuração do bucket de teste, com um prefixo novo por padrão. */
export function testS3Settings(prefix = `teste-${randomUUID()}`): S3Settings {
  return {
    endpoint: required("TEST_S3_ENDPOINT"),
    region: TEST_S3_REGION,
    bucket: TEST_S3_BUCKET,
    accessKeyId: required("TEST_S3_ACCESS_KEY_ID"),
    secretAccessKey: required("TEST_S3_SECRET_ACCESS_KEY"),
    prefix,
  };
}

/** As variáveis de ambiente de uma instalação com as mídias no bucket de teste. */
export function testS3Env(prefix = `teste-${randomUUID()}`): Record<string, string> {
  const settings = testS3Settings(prefix);
  return {
    MEDIA_STORAGE: "s3",
    S3_ENDPOINT: settings.endpoint,
    S3_REGION: settings.region,
    S3_BUCKET: settings.bucket,
    S3_ACCESS_KEY_ID: settings.accessKeyId,
    S3_SECRET_ACCESS_KEY: settings.secretAccessKey,
    S3_PREFIX: settings.prefix,
  };
}

/** Cria o bucket de teste, se ainda não existir (global-setup). */
export async function ensureTestBucket(): Promise<void> {
  const settings = testS3Settings("");
  const signed = await new AwsV4Signer({
    method: "PUT",
    url: `${settings.endpoint}/${settings.bucket}`,
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: "s3",
    region: settings.region,
  }).sign();
  const response = await fetch(signed.url, { method: "PUT", headers: signed.headers });
  const body = await response.text();
  if (response.ok || /BucketAlreadyOwnedByYou|BucketAlreadyExists/.test(body)) return;
  throw new Error(`Bucket de teste não criado (HTTP ${response.status}).`);
}
