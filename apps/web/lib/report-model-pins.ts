// Initial pins: public Hugging Face tree LFS SHA-256 metadata at the exact revisions
// in report-model-assets; small files hashed from those HTTPS revision URLs, 2026-10-30.
// ORT 1.31.0-dev.20260914-8d85527a0 bytes hashed from its exact jsDelivr npm URL;
// factory also matches installed locked Transformers 4.3.2 dist (46,851 bytes).
// These pins contain later CDN/cache changes; initial upstream release trust remains.
export type ReportAssetPin = { sha256: string; size: number };
export const REPORT_MODEL_PINS: Record<'lfm3' | 'qwen3.5-2b', Record<string, ReportAssetPin>> = {
  lfm3: {
    'chat_template.jinja': { size: 12129, sha256: 'f45005c50cd2a97329722bf3a2dee9f16c04cdf825a589b280fb7e99e6827818' },
    'config.json': { size: 1549, sha256: 'beb7c0a3e61147e15b50151728b8dc15b994c46a3cd524264b98b1485b1acf9c' },
    'generation_config.json': { size: 241, sha256: '422ed8749f8849f763ffe836a709a2c58e1adcf3d32dfa4da48b3959e87ecce9' },
    'special_tokens_map.json': { size: 92, sha256: '7946f864cbfb62a1b041bda937244210a1a87f4a6cab3a48b791131b2cd57f88' },
    'tokenizer_config.json': { size: 14262, sha256: '4e1748d03b2162c6cf5d53b13cd0cf01aae0c98d47a8b99bfb737d7fdc3d1d05' },
    'tokenizer.json': { size: 17908635, sha256: '7e226e34bface23ccf6e495d157bf77186c1c30a7659880e1a8994db528c3701' },
    'onnx/model_q4f16.onnx': { size: 296714, sha256: 'ef4f1e8b5e1af2e1a64230c71a344954fa047db7f3d718437908030817a0ee73' },
    'onnx/model_q4f16.onnx_data': { size: 1087789056, sha256: '7a83bb217011b85cdab7f0d42806f32b86dc4365201fd5a68bffa5b41f40cce7' },
  },
  'qwen3.5-2b': {
    'chat_template.jinja': { size: 7755, sha256: '273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80' },
    'config.json': { size: 2993, sha256: 'b028de63b0ed8b37107acaaf1475d40d6d4feb5721153674e7d1d0bdbfd0f258' },
    'generation_config.json': { size: 248, sha256: 'dc0cbe66543f310896469b7b1448af792f403293a1080baaf04d586c57b23e48' },
    'preprocessor_config.json': { size: 336, sha256: '6a970fd06f30e6943b3e2c14d5d3b42d49b06cf99b99103d56689bef462d90f8' },
    'processor_config.json': { size: 1300, sha256: '14932921ca485d458a04dafd8069fbb0a4505622a48208d19ed247115801385b' },
    'tokenizer_config.json': { size: 10069, sha256: '5dcac2c1306b11d1e18ec4c024a174bded2ca3178ce87b0aa590711696407f3d' },
    'tokenizer.json': { size: 19226111, sha256: '89da80cc6689bef4d90cc1028249436975ffb0814618f1d93c65310e05801a9b' },
    'onnx/decoder_model_merged_q4f16.onnx': { size: 707377, sha256: 'c567d4d34dc97185e85bb40c9c30d6f73133858b1f8a32b90166b7fea4b653bf' },
    'onnx/decoder_model_merged_q4f16.onnx_data': { size: 1088892928, sha256: '06dd7841f90e5c4ecc029193a29478750ae9dcbfeaf8cfb223cf8b69cc5666d6' },
    'onnx/embed_tokens_q4f16.onnx': { size: 1064, sha256: '802a072ff21f540eda7f343aa71dbb0354c8859caaf34f09b3bf8117725d7de8' },
    'onnx/embed_tokens_q4f16.onnx_data': { size: 294010880, sha256: '650aa8eb39b7404ca2c908d78243c82b6fd88321feeb8fca175745806c6b3a81' },
    'onnx/vision_encoder_q4f16.onnx': { size: 394142, sha256: '2999a8fb031d394a0697c5413eb0bb624e45e4c3aacefd67524d4627679423d5' },
    'onnx/vision_encoder_q4f16.onnx_data': { size: 196945920, sha256: 'c54ed06141904a99fa05a9ffaf460ee05441d50dde54f784ec2ae71a43c58314' },
  },
};
export const REPORT_RUNTIME_PINS: Record<string, ReportAssetPin> = {
  'ort-wasm-simd-threaded.jsep.mjs': { size: 46851, sha256: 'c2f80e915e9df63289788a99d434d8c4e00e64e9c1f030f4b80b022458dd2c99' },
  'ort-wasm-simd-threaded.jsep.wasm': { size: 28352885, sha256: '62ff86b2f2fa3a79eb87a7e4720e8ea9051942bf975f314181bf7dcef2feac06' },
};
