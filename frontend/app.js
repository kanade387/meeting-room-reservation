const roomList = document.querySelector('#rooms');
const status = document.querySelector('#status');

function createRoomCard(room) {
  const card = document.createElement('li');
  const number = document.createElement('span');
  number.className = 'room-number';
  number.textContent = room.roomNumber;
  const name = document.createElement('h3');
  name.textContent = room.name;
  const details = document.createElement('p');
  details.textContent = `${room.capacity} 人 · ${room.area} ㎡`;
  const purpose = document.createElement('p');
  purpose.textContent = room.purpose;
  card.append(number, name, details, purpose);
  return card;
}

try {
  const response = await fetch('/api/rooms');
  if (!response.ok) throw new Error('请求失败');
  const { data } = await response.json();
  roomList.replaceChildren(...data.map(createRoomCard));
  status.textContent = data.length ? '' : '暂无会议室';
} catch {
  status.textContent = '会议室加载失败，请刷新页面重试。';
}
