// Phone and USB-C cable presets for the form. Phone sizes are the bare phone (height x width
// x thickness, mm) from the makers' spec sheets; the form adds the case on top. Check them
// against your own phone before cutting. USB-C models only (no micro-USB A-series).
// Speaker: which side of the USB-C port the bottom loudspeaker is on, looking at the screen
// with the phone upright ('R' unless given), or 'F' when the speakers fire from the front.
var Presets = (function(){
  const PHONES = [
    ['Apple', [
      ['iPhone 17 Pro Max', 163.4, 78.0, 8.75], ['iPhone 17 Pro', 150.0, 71.9, 8.75],
      ['iPhone Air', 156.2, 74.7, 5.64],        ['iPhone 17', 149.6, 71.5, 7.95],
      ['iPhone 16 Pro Max', 163.0, 77.6, 8.25], ['iPhone 16 Pro', 149.6, 71.5, 8.25],
      ['iPhone 16 Plus', 160.9, 77.8, 7.8],     ['iPhone 16', 147.6, 71.6, 7.8],
      ['iPhone 16e', 146.7, 71.5, 7.8],
      ['iPhone 15 Pro Max', 159.9, 76.7, 8.25], ['iPhone 15 Pro', 146.6, 70.6, 8.25],
      ['iPhone 15 Plus', 160.9, 77.8, 7.8],     ['iPhone 15', 147.6, 71.6, 7.8],
    ]],
    ['Samsung Galaxy S', [
      ['Galaxy S25 Ultra', 162.8, 77.6, 8.2], ['Galaxy S25+', 158.4, 75.8, 7.3], ['Galaxy S25', 146.9, 70.5, 7.2],
      ['Galaxy S24 Ultra', 162.3, 79.0, 8.6], ['Galaxy S24+', 158.5, 75.9, 7.7], ['Galaxy S24', 147.0, 70.6, 7.6],
    ]],
    ['Samsung Galaxy A', [
      ['Galaxy A56 5G', 162.2, 77.5, 7.4], ['Galaxy A36 5G', 162.9, 78.2, 7.4], ['Galaxy A26 5G', 164.0, 77.5, 7.7],
      ['Galaxy A17', 164.4, 77.9, 7.5],    ['Galaxy A07', 167.4, 77.4, 7.6],
      ['Galaxy A55', 161.1, 77.4, 8.2],    ['Galaxy A35', 161.7, 78.0, 8.2],    ['Galaxy A25 5G', 161.0, 76.5, 8.3],
      ['Galaxy A16 5G', 164.4, 77.9, 7.9], ['Galaxy A16', 164.4, 77.9, 7.9],    ['Galaxy A15 5G', 160.1, 76.8, 8.4],
      ['Galaxy A15', 160.1, 76.8, 8.4],    ['Galaxy A06', 167.3, 77.3, 8.0],
      ['Galaxy A54 5G', 158.2, 76.7, 8.2], ['Galaxy A34 5G', 161.3, 78.1, 8.2], ['Galaxy A24', 162.1, 77.6, 8.3],
      ['Galaxy A14 5G', 167.7, 78.0, 9.1], ['Galaxy A14', 167.7, 78.0, 9.1],    ['Galaxy A05s', 168.0, 77.8, 8.8],
      ['Galaxy A05', 168.8, 78.2, 8.8],
      ['Galaxy A73 5G', 163.7, 76.1, 7.6], ['Galaxy A53 5G', 159.6, 74.8, 8.1], ['Galaxy A33 5G', 159.7, 74.0, 8.1],
      ['Galaxy A23 5G', 165.4, 77.0, 8.4], ['Galaxy A23', 164.5, 77.0, 8.4],    ['Galaxy A13 5G', 164.5, 76.5, 8.8],
      ['Galaxy A13', 165.1, 76.4, 8.8],    ['Galaxy A04s', 164.7, 76.7, 9.1],   ['Galaxy A04', 164.4, 76.3, 9.1],
      ['Galaxy A04e', 164.2, 75.9, 9.1],
      ['Galaxy A72', 165.0, 77.4, 8.4],    ['Galaxy A52s 5G', 159.9, 75.1, 8.4], ['Galaxy A52 5G', 159.9, 75.1, 8.4],
      ['Galaxy A52', 159.9, 75.1, 8.4],    ['Galaxy A42 5G', 164.4, 75.9, 8.6], ['Galaxy A32 5G', 164.2, 76.1, 9.1],
      ['Galaxy A32', 158.9, 73.6, 8.4],    ['Galaxy A22 5G', 167.2, 76.4, 9.0], ['Galaxy A22', 159.3, 73.6, 8.4],
      ['Galaxy A12', 164.0, 75.8, 8.9],    ['Galaxy A03s', 164.2, 75.9, 9.1],   ['Galaxy A03', 164.2, 75.9, 9.1],
      ['Galaxy A71 5G', 162.5, 75.5, 8.1], ['Galaxy A71', 163.6, 76.0, 7.7],    ['Galaxy A51 5G', 158.9, 73.6, 8.7],
      ['Galaxy A51', 158.5, 73.6, 7.9],    ['Galaxy A41', 149.9, 69.8, 7.9],    ['Galaxy A31', 159.3, 73.1, 8.6],
      ['Galaxy A21s', 163.7, 75.3, 8.9],   ['Galaxy A21', 167.8, 76.7, 8.1],    ['Galaxy A11', 161.4, 76.3, 8.0],
      ['Galaxy A90 5G', 164.8, 76.4, 8.4], ['Galaxy A80', 165.2, 76.5, 9.3],    ['Galaxy A70', 164.3, 76.7, 7.9],
      ['Galaxy A50s', 158.5, 74.5, 7.7],   ['Galaxy A50', 158.5, 74.7, 7.7],    ['Galaxy A40', 144.4, 69.2, 7.9],
      ['Galaxy A30s', 158.5, 74.7, 7.8],   ['Galaxy A30', 158.5, 74.7, 7.7],    ['Galaxy A20s', 163.3, 77.5, 8.0],
      ['Galaxy A20', 158.4, 74.7, 7.8],
    ]],
    ['Google Pixel', [
      ['Pixel 10 Pro Fold (closed)', 154.9, 76.3, 10.8], ['Pixel 10 Pro XL', 162.8, 76.6, 8.5],
      ['Pixel 10 Pro', 152.8, 72.0, 8.6],  ['Pixel 10', 152.8, 72.0, 8.6],
      ['Pixel 9 Pro Fold (closed)', 155.2, 77.1, 10.5], ['Pixel 9 Pro XL', 162.8, 76.6, 8.5],
      ['Pixel 9 Pro', 152.8, 72.0, 8.5],   ['Pixel 9', 152.8, 72.0, 8.5],      ['Pixel 9a', 154.7, 73.3, 8.9],
      ['Pixel Fold (closed)', 139.7, 79.5, 12.1],
      ['Pixel 8 Pro', 162.6, 76.5, 8.8],   ['Pixel 8', 150.5, 70.8, 8.9],      ['Pixel 8a', 152.1, 72.7, 8.9],
      ['Pixel 7 Pro', 162.9, 76.6, 8.9],   ['Pixel 7', 155.6, 73.2, 8.7],      ['Pixel 7a', 152.0, 72.9, 9.0],
      ['Pixel 6 Pro', 163.9, 75.9, 8.9],   ['Pixel 6', 158.6, 74.8, 8.9],      ['Pixel 6a', 152.2, 71.8, 8.9],
      ['Pixel 5a', 156.2, 73.2, 8.8],      ['Pixel 5', 144.7, 70.4, 8.0],
      ['Pixel 4a 5G', 153.9, 74.0, 8.2],   ['Pixel 4a', 144.0, 69.4, 8.2],
      ['Pixel 4 XL', 160.4, 75.1, 8.2],    ['Pixel 4', 147.1, 68.8, 8.2],
      ['Pixel 3a XL', 160.1, 76.1, 8.2],   ['Pixel 3a', 151.3, 70.1, 8.2],
      ['Pixel 3 XL', 158.0, 76.7, 7.9, 'F'], ['Pixel 3', 145.6, 68.2, 7.9, 'F'],
      ['Pixel 2 XL', 157.9, 76.7, 7.9, 'F'], ['Pixel 2', 145.7, 69.7, 7.8, 'F'],
      ['Pixel XL', 154.7, 75.7, 8.5],      ['Pixel', 143.8, 69.5, 8.5],
    ]],
    ['OnePlus', [
      ['OnePlus 13', 162.9, 76.5, 8.9], ['OnePlus 12', 164.3, 75.8, 9.15],
    ]],
  ];

  // USB-C plug body: width along the phone's bottom edge, thickness front to back, length
  // below the phone (case) face, cable Ø. Straight: the cable leaves the end of the plug.
  // 90°: the head is shorter and the cable leaves its side, pointed towards the phone's back.
  const CABLES = {
    std: {plugW:12.5, plugT:7, plugLen:16, cableDia:4},
    r90: {plugW:12.5, plugT:7, plugLen:11, cableDia:4},
  };

  const SIDE = {R:'right', L:'left', F:'front'};
  const byName = {};
  PHONES.forEach(([, list])=> list.forEach(([name, h, w, t, spk])=>
    byName[name] = {phoneH:h, phoneW:w, phoneT:t, speakerSide:SIDE[spk || 'R']}));

  return {PHONES, CABLES, phone:name => byName[name] || null};
})();
