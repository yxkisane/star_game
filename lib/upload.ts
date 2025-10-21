import { getApiOrigin } from './env';

export async function uploadBase64(dataUrl: string, type: 'avatar' | 'card' | 'image' = 'image'): Promise<string> {
  const endpoint = getApiOrigin();
  const res = await fetch(`${endpoint}/upload-base64`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl, type }),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) throw new Error(data?.error || '上传失败');
  return data.url as string;
}
