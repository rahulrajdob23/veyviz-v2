declare module 'crypto-js' {
  type WordArray = { toString(encoder?: unknown): string };
  const crypto: { lib: { WordArray: { create(data: ArrayBuffer): WordArray } }; enc: { Base64: unknown }; MD5(data: WordArray): WordArray };
  export default crypto;
}
