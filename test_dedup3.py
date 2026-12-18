def sort_key(row):
    is_cent = row.get('is_centralized') or 0
    size = row.get('file_size') or 0
    meta_score = 0
    source_prio = 1
    run_id = row.get('run_id') or 0
    return (-is_cent, -size, -meta_score, source_prio, -run_id)

rows = [
    {'file_id': 1, 'is_centralized': 1, 'run_id': 1, 'file_size': 100},
    {'file_id': 2, 'is_centralized': 0, 'run_id': 8, 'file_size': 100},
    {'file_id': 3, 'is_centralized': 0, 'run_id': 17, 'file_size': 100}
]

sorted_rows = sorted(rows, key=sort_key)
print("Best candidate run_id:", sorted_rows[0]['run_id'])
