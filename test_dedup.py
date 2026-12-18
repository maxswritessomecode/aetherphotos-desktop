def sort_key(row):
    size = row.get('file_size') or 0
    meta_score = 0
    source_prio = 1
    run_id = row.get('run_id') or 0
    return (-size, -meta_score, source_prio, -run_id)

rows = [
    {'file_id': 1, 'run_id': 8, 'file_size': 100},
    {'file_id': 2, 'run_id': 14, 'file_size': 100}
]

sorted_rows = sorted(rows, key=sort_key)
print(sorted_rows[0])
