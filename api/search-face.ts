import { SearchFacesByImageCommand } from '@aws-sdk/client-rekognition';
import { COLLECTION_ID, awsConfigured, awsError, readJsonBody, rekognition } from './_aws.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  if (!awsConfigured()) {
    return res.status(500).json({
      ok: false,
      error: { code: 'NotConfigured', message: 'AWS の環境変数が設定されていません。' },
    });
  }
  try {
    const body = await readJsonBody(req);
    const imageBase64 = String(body.imageBase64 || '');
    const thresholdRaw = Number(body.threshold ?? 90);
    const threshold = Number.isFinite(thresholdRaw) ? Math.min(100, Math.max(0, thresholdRaw)) : 90;
    if (!imageBase64) {
      return res
        .status(400)
        .json({ ok: false, error: { code: 'BadRequest', message: 'imageBase64 が必要です。' } });
    }
    const started = Date.now();
    const out = await rekognition().send(
      new SearchFacesByImageCommand({
        CollectionId: COLLECTION_ID,
        Image: { Bytes: Buffer.from(imageBase64, 'base64') },
        FaceMatchThreshold: threshold,
        MaxFaces: 1,
        QualityFilter: 'AUTO',
      }),
    );
    const processingSeconds = (Date.now() - started) / 1000;
    const match = out.FaceMatches?.[0];
    if (!match?.Face?.ExternalImageId) {
      return res.status(200).json({
        ok: true,
        matched: false,
        externalId: null,
        similarity: null,
        processingSeconds,
        searchedFaceConfidence: out.SearchedFaceConfidence ?? null,
      });
    }
    return res.status(200).json({
      ok: true,
      matched: true,
      externalId: match.Face.ExternalImageId,
      similarity: match.Similarity ?? null,
      processingSeconds,
      searchedFaceConfidence: out.SearchedFaceConfidence ?? null,
    });
  } catch (e) {
    // InvalidParameterException などは「顔が写っていない」ケースを含むため、
    // エラーコードをそのまま返して画面側で原因別に案内する
    return res.status(200).json({ ok: false, error: awsError(e) });
  }
}
