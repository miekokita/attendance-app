import { IndexFacesCommand } from '@aws-sdk/client-rekognition';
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
    const externalId = String(body.externalId || '');
    if (!imageBase64 || !externalId) {
      return res
        .status(400)
        .json({ ok: false, error: { code: 'BadRequest', message: 'imageBase64 と externalId が必要です。' } });
    }
    const out = await rekognition().send(
      new IndexFacesCommand({
        CollectionId: COLLECTION_ID,
        ExternalImageId: externalId,
        Image: { Bytes: Buffer.from(imageBase64, 'base64') },
        MaxFaces: 1,
        QualityFilter: 'AUTO',
        DetectionAttributes: [],
      }),
    );
    const record = out.FaceRecords?.[0];
    if (!record?.Face?.FaceId) {
      return res.status(200).json({
        ok: false,
        error: {
          code: 'NoFaceIndexed',
          message: '顔を登録できませんでした。顔がはっきり写る写真で撮り直してください。',
        },
      });
    }
    return res.status(200).json({ ok: true, faceId: record.Face.FaceId });
  } catch (e) {
    return res.status(200).json({ ok: false, error: awsError(e) });
  }
}
