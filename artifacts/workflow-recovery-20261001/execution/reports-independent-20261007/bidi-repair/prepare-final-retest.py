"""One further ROOT-authorized PDF; preserve first retest bytes/evidence."""
from pathlib import Path
here=Path(__file__).resolve().parent
runner=(here/'render-exact.cjs').read_text()
runner=runner.replace('candidate-synthetic-ar-long-bidi-fixed.pdf','candidate-synthetic-ar-long-bidi-final.pdf')
runner=runner.replace('render-receipt-synthetic-ar-long-bidi-fixed.json','render-receipt-synthetic-ar-long-bidi-final.json')
with (here/'render-final.cjs').open('x',encoding='utf-8',newline='\n') as out:out.write(runner)
inspect=(here/'inspect-bidi.py').read_text()
inspect=inspect.replace('inspection-bidi-fixed','inspection-bidi-final')
inspect=inspect.replace('candidate-synthetic-ar-long-bidi-fixed.pdf','candidate-synthetic-ar-long-bidi-final.pdf')
inspect=inspect.replace('render-receipt-synthetic-ar-long-bidi-fixed.json','render-receipt-synthetic-ar-long-bidi-final.json')
with (here/'inspect-bidi-final.py').open('x',encoding='utf-8',newline='\n') as out:out.write(inspect)
print('Final adapter and affected-page inspector prepared; first retest preserved.')
