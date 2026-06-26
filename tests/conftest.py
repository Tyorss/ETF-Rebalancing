import sys
from pathlib import Path

# 저장소 루트를 path 에 추가해 `import etl...` 가능하게.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
