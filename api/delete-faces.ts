import {
  ListFacesCommand,
  DeleteFacesCommand,
} from '@aws-sdk/client-rekognition';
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
    const externalId = String(body.externalId || '');
    if (!externalId) {
      return res
        .status(400)
        .json({ ok: false, error: { code: 'BadRequest', message: 'externalId が必要です。' } });
    }
    const client = rekognition();
    const faceIds: string[] = [];
    let token: string | undefined;
    do {
      const list = await client.send(
        new ListFacesCommand({ CollectionId: COLLECTION_ID, NextToken: token, MaxResults: 1000 }),
      );
      for (const f of list.Faces ?? []) {
        if (f.ExternalImageId === externalId && f.FaceId) faceIds.push(f.FaceId);
      }
      token = list.NextToken;
    } while (token);

    if (faceIds.length > 0) {
      await client.send(
        new DeleteFacesCommand({ CollectionId: COLLECTION_ID, FaceIds: faceIds }),
      );
    }
    return res.status(200).json({ ok: true, deleted: faceIds.length });
  } catch (e) {
    return res.status(200).json({ ok: false, error: awsError(e) });
  }
}
