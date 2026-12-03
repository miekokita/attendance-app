import {
  ListCollectionsCommand,
  CreateCollectionCommand,
} from '@aws-sdk/client-rekognition';
import { COLLECTION_ID, awsConfigured, awsError, awsRegion, rekognition } from './_aws.js';

export default async function handler(_req: unknown, res: any) {
  if (!awsConfigured()) {
    return res.status(200).json({
      connected: false,
      configured: false,
      region: awsRegion(),
      collections: [],
      created: false,
      error: {
        code: 'NotConfigured',
        message:
          'Vercel の環境変数 AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY が設定されていません。',
      },
    });
  }
  try {
    const client = rekognition();
    const list = await client.send(new ListCollectionsCommand({ MaxResults: 100 }));
    const collections = list.CollectionIds ?? [];
    let created = false;
    if (!collections.includes(COLLECTION_ID)) {
      await client.send(new CreateCollectionCommand({ CollectionId: COLLECTION_ID }));
      created = true;
      collections.push(COLLECTION_ID);
    }
    return res.status(200).json({
      connected: true,
      configured: true,
      region: awsRegion(),
      collections,
      created,
      error: null,
    });
  } catch (e) {
    // 失敗時は AWS の実エラー（コードとメッセージ）をそのまま返す
    return res.status(200).json({
      connected: false,
      configured: true,
      region: awsRegion(),
      collections: [],
      created: false,
      error: awsError(e),
    });
  }
}
