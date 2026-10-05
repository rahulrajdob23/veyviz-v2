# Acceptance matrix execution status

Execution against the saved133 families. A narrower check passing does not accept every variant in its family.

| Area | Families | With evidence/in progress | Staging baseline failures | Blocked | Accepted workflows |
|---|---:|---:|---|---|---:|
| Dashboard and Alerts | 13 | 11 | B02 | — | 8 |
| Drawing | 21 | 21 | D01 | — | 20 |
| AI synchronization | 11 | 11 | — | — | 11 |
| LPR | 10 | 9 | — | — | 8 |
| Notifications | 9 | 8 | — | N09 | 8 |
| Watchlist | 6 | 6 | — | — | 6 |
| Recordings | 8 | 6 | — | — | 5 |
| Face Search | 6 | 6 | F01 | — | 6 |
| Analytics and measurement | 17 | 16 | — | — | 11 |
| Reports | 18 | 18 | R01 | — | 15 |
| Permissions and connected workflows | 14 | 6 | — | — | 0 |

Accepted complete families: A08, V07, LP08, DA07, D19, R01, R03, N01, N02, R12, N03, V01, DA05, F06, D14, D12, D13, F05, D10, AI06, AI07, D11, V06, LP05, DA04, A06, N07, A04, N06, R04, D09, N05, B02, LP07, R16, R15, R05, D20, R07, A01, DA01, V04, LP04, LP03, V03, W05, LP01, DA02, DA03, F01, F02, F04, N08, F03, AI08, N04, D17, R06, R02, LP02, R13, R14, D01, D02, D04, D05, D03, D06, D15, D16, AI01, AI02, AI03, AI04, AI09, AI11, AI05, D08, A05, D18, DA08, A10, MR02, MR03, MR04, MR05, W04, W01, MR06, W02, W03, LP06, R09, D07, AI10, W06, R08, R17 (98/133, 73.7%). V01 is qualified to its retained staging revision; other accepted families use local connected proofs. Coverage is not completion. Exact runtime revisions and controlled inputs remain in each receipt. Full canonical Docker verification is unpassed; affected images need refresh. No deployment or external messages.

N09 requires real WhatsApp/email and designated recipient receipts. It is blocked by the first-round no-send instruction; local receiver checks cannot accept it.

Exact sequences, observations and limits are in [coverage-ledger.json](./coverage-ledger.json). Original dirty work is preserved: six exact hashes and three strictly reconstructed files. Removing only two runtime host/port lines, or reversing the eight reviewed incident-period hunks then stripping four prior Dashboard delivery additions, reproduces each original hash exactly. No deployment or external WhatsApp/email.
