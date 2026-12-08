// Independent, reproducible fixture series. No manufacturer payloads or live counters.
function series(seed, base, amplitude) {
  return Array.from({ length: 24 }, (_, hour) => Math.round(
    base + amplitude * (.46 * Math.sin(hour * .54 + seed) + .34 * Math.cos(hour * .93 - seed) + .17 * Math.sin(hour * 1.42))
  ));
}

function procedures(seed, scale, yieldPercent) {
  return series(seed, scale, scale * .65).map((attempt, hour) => ({
    attempt,
    success: Math.round(attempt * (yieldPercent - (hour + seed) % 5) / 100),
  }));
}

const weeklyVolumes = [
  [626, 592, 739, 684, 748, 524, 404],
  [567, 620, 604, 652, 636, 435, 395],
];

const makeRackAvailability = (group, down, unknown, completed, ongoing, excluded) => ({
  group,
  up: 720 - down - unknown - excluded,
  down,
  unknown,
  excluded,
  failures: completed.length + ongoing,
  repairHours: completed.reduce((total, duration) => total + duration, 0),
  repairs: completed.length,
  ongoing,
});

export const metricFixtures = {
  // Each value below is an explicitly generated sample, and carries no operational claims.
  volume: weeklyVolumes,
  traffic: {
    service: [series(1, 135, 71), series(2, 75, 37)],
    pdcp: [series(3, 112, 39), series(4, 55, 28)],
    air: [series(4, 155, 68), series(5, 92, 47)],
  },
  quality: {
    rrc: procedures(2, 840, 99),
    handover: procedures(3, 350, 98),
    drb: procedures(4, 560, 98),
    pdu: procedures(5, 520, 97),
  },
  processing: {
    gtp: [series(2, 265, 148), series(4, 127, 69)],
    pdcp: [series(5, 308, 89), series(2, 162, 50)],
    ethernet: [series(3, 315, 106), series(1, 178, 94)],
    registration: procedures(4, 620, 98),
    authentication: procedures(2, 529, 99),
    qos: procedures(3, 470, 96),
  },
  // 30-day scenario fixture: 720 hours each, excluding declared maintenance from coverage.
  availability: [
    makeRackAvailability('응용서버', 11, 14, [3, 4], 1, 2),
    makeRackAvailability('네트워크', 5, 24, [1, 4], 0, 0),
    makeRackAvailability('전원 설비', 0, 12, [], 0, 6),
    makeRackAvailability('IoT 설비', 21, 40, [5, 7], 1, 0),
  ],
};
