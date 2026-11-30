INSERT INTO rooms (name, room_number, capacity, area, purpose)
VALUES ('晨光会议室', 'A101', 8, 24, '小组讨论'),
       ('青松会议室', 'B201', 16, 48, '部门会议')
ON CONFLICT (room_number) DO NOTHING;
