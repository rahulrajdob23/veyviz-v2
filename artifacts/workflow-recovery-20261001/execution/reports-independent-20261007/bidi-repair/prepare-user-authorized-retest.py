"""Fresh user-authorized admission; preserve the refused attempt receipt."""
from pathlib import Path
here=Path(__file__).resolve().parent
runner=(here/'render-final.cjs').read_text()
runner=runner.replace('candidate-synthetic-ar-long-bidi-final.pdf','candidate-synthetic-ar-long-bidi-verified.pdf')
runner=runner.replace('render-receipt-synthetic-ar-long-bidi-final.json','render-receipt-synthetic-ar-long-bidi-verified.json')
with (here/'render-verified.cjs').open('x',encoding='utf-8',newline='\n') as out:out.write(runner)
inspect=(here/'inspect-bidi-final.py').read_text()
inspect=inspect.replace('inspection-bidi-final','inspection-bidi-verified')
inspect=inspect.replace('candidate-synthetic-ar-long-bidi-final.pdf','candidate-synthetic-ar-long-bidi-verified.pdf')
inspect=inspect.replace('render-receipt-synthetic-ar-long-bidi-final.json','render-receipt-synthetic-ar-long-bidi-verified.json')
with (here/'inspect-bidi-verified.py').open('x',encoding='utf-8',newline='\n') as out:out.write(inspect)
print('Fresh user-authorized admission adapter ready; previous refusal preserved.')
