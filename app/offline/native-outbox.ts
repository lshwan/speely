import { Capacitor, registerPlugin } from '@capacitor/core';

const native = registerPlugin<{
  erase(options: { ownerId: string }): Promise<void>;
  seal(options: {
    ownerId: string;
    plaintext: string;
    aad: string;
  }): Promise<{ iv: string; ciphertext: string }>;
  open(options: {
    ownerId: string;
    iv: string;
    ciphertext: string;
    aad: string;
  }): Promise<{ plaintext: string }>;
}>('NativeOutboxCrypto');

export const usesNativeOutboxKey = () => Capacitor.getPlatform() === 'ios';

export async function eraseNativeOutboxKey(ownerId: string) {
  if (usesNativeOutboxKey()) await native.erase({ ownerId });
}

const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));

const decode = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));

export async function sealNativeOutbox(ownerId: string, plaintext: string, aad: Uint8Array) {
  const sealed = await native.seal({ ownerId, plaintext, aad: encode(aad) });
  return {
    iv: decode(sealed.iv),
    ciphertext: decode(sealed.ciphertext).buffer,
    storage: 'ios-keychain' as const,
  };
}

type OpenNativeOutboxOptions = {
  ownerId: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  additionalData: Uint8Array;
};

export async function openNativeOutbox({
  ownerId,
  iv,
  ciphertext,
  additionalData,
}: OpenNativeOutboxOptions) {
  if (!usesNativeOutboxKey()) throw new Error('이 요청은 원래 보관한 iOS 기기에서 복구해야 해요.');
  return (
    await native.open({
      ownerId,
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(ciphertext)),
      aad: encode(additionalData),
    })
  ).plaintext;
}
