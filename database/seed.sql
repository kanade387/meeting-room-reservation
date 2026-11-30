WITH sample_rooms (name, room_number, capacity, area, purpose) AS (
    VALUES ('晨光会议室', 'A101', 8, 24, '小组讨论'),
           ('青松会议室', 'B201', 16, 48, '部门会议')
)
INSERT INTO rooms (name, room_number, capacity, area, purpose, created_at)
SELECT s.name, s.room_number, s.capacity, s.area, s.purpose, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM sample_rooms AS s
WHERE NOT EXISTS (SELECT 1 FROM rooms AS r WHERE r.room_number = s.room_number);
