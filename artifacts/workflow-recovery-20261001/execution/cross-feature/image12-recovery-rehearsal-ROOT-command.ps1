$env:C06_C07_C05_C08_IMAGE10_PACKET_SHA='43279cd0c975390fd5a31e7cae30dbcf5c4b154958bc62a72c25599cbb2edd25'
$env:C06_C07_C05_C08_IMAGE09_PACKET_SHA='558741347f8458c278cbdb5caf665b91b35c28a5248c5513aeab39f228abecc9'
$env:C06_C07_C05_C08_IMAGE08_PACKET_SHA='6b4fcc09146b0f334ac83c72d2680e2e1e58bf9b5083d426965049dca7cf6f7c'
$env:C06_C07_C05_C08_IMAGE07_PACKET_SHA='d9e0f0f117eca6043f410b1cbeefe35d3df4ac1986806577cbbbffabdbbfe051'
Remove-Item Env:C08_IMAGE06_ATTACH -ErrorAction SilentlyContinue
$env:C01_C02_RUNTIME_LEASE='exclusive'
$env:C06_C07_ATTACH='approved'
$env:C06_C07_C05_IMAGE04_PACKET_SHA='67bf965730849919feb67ec49cfca1df09f4412bf702e6983cff6046d71626cd'
$env:C06_C07_C05_IMAGE05_PACKET_SHA='9a700286c60f036241692071844eed78ce61525ca7a46599c7ffba7aa7179d5f'
$env:C06_C07_C05_C08_IMAGE06_PACKET_SHA='1eaae107c2cdef9f13a536ea170e96b21f42de5f70579ce3083ffadfe64a7b5c'
# Source-only derivative; exact root admission must replace the false launch/review gates first.
# C08 additionally needs C08_IMAGE06_ATTACH=approved and a separately reviewed exact live-parent descriptor.
& 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\cross-feature\image12-recovery-launcher03.ps1' -DescriptorPath 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\cross-feature\image12-recovery-rehearsal-descriptor-ROOT-ADMITTED.json' -DescriptorSHA256 '4c88d6e7698c588b23c689ac2c2626bf148e05c8dc5200c0f1fb0b72e35319fd'
