import sqlite3
conn = sqlite3.connect("/Volumes/T9_2T/Centralized Photos/registry.db")
cursor = conn.cursor()
cursor.execute("SELECT * FROM files WHERE sha256 = 'eae109e8ef0edcd623817b20c4d8f545474186828c960a6787d3259914e14801'")
rows = []
columns = [desc[0] for desc in cursor.description]
for row in cursor.fetchall():
    rows.append(dict(zip(columns, row)))

def _get_metadata_score(row):
    score = 0
    fields = ['exif_date', 'latitude', 'longitude', 'camera_make', 'camera_model']
    for f in fields:
        if row.get(f) is not None and row.get(f) != '':
            score += 1
    return score

def sort_key(row):
    size = row.get('file_size') or 0
    meta_score = _get_metadata_score(row)
    source_prio = 1
    run_id = row.get('run_id') or 0
    return (-size, -meta_score, source_prio, -run_id)

for r in rows:
    print(f"run_id: {r['run_id']}, size: {r['file_size']}, score: {_get_metadata_score(r)}, key: {sort_key(r)}")

sorted_rows = sorted(rows, key=sort_key)
print("Best candidate run_id:", sorted_rows[0]['run_id'])
