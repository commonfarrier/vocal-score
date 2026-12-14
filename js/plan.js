// 7-day training plan built from the weakest skill in a take.

const EXERCISES = {
  accuracy: [
    ['Drone match', 'Play one steady note on a piano app and hum along for 30 seconds. Adjust until the buzz disappears.'],
    ['Five-note scale', "Sing do-re-mi-fa-so slowly on \"nah\". Check each note on the tuner before moving on."],
    ['Sing, check, sing', 'Sing the first line of your song, then play its first note on a piano app. Were you on it?'],
    ['Stop-on-a-note sirens', "Glide slowly from low to high on \"ooh\" and stop dead on three notes you pick."],
  ],
  stability: [
    ['Long tones', 'Hold one comfortable note for 8 slow counts. Keep the tuner needle still the whole time.'],
    ['Hiss for breath', 'Breathe in for 4 counts, hiss out for 12. Repeat 5 times.'],
    ['Straw hum', 'Hum through a drinking straw for 2 minutes. It steadies your airflow without strain.'],
    ['Soft, loud, soft', 'Hold one note and swell from quiet to medium and back without the pitch moving.'],
  ],
  range: [
    ['Lip trills', 'Trill your lips and slide up and down five notes. Start one step higher each round.'],
    ['Ng sirens', "Sing \"ng\" (as in sing) and glide from your lowest to your highest comfortable note."],
    ['Octave jumps', "Sing a note, then the same note an octave up on \"ooh\". Keep it light."],
    ['Head-voice ooh', "Sing a soft \"ooh\" near the top of your range. Quiet is fine, strain is not."],
  ],
};

export const SKILL_LABEL = { accuracy: 'pitch accuracy', stability: 'control', range: 'range' };

export const PLAN_HEADLINE = {
  accuracy: 'Land every note dead centre',
  stability: 'Hold notes without the wobble',
  range: 'Add notes to the top of your range',
};

const DAY_TITLES = {
  accuracy: ['Find the centre', 'Scales, slowly', 'Check yourself', 'Pinpoint glides', 'Your song, note by note', 'Put it together'],
  stability: ['Steady air', 'Long tones', 'Straw day', 'Swells', 'Hold the chorus', 'Put it together'],
  range: ['Warm the top', 'Sirens', 'Octave jumps', 'Light and high', 'Stretch the chorus', 'Put it together'],
};

export function buildPlan(weakest, secondWeakest) {
  const main = EXERCISES[weakest];
  const side = EXERCISES[secondWeakest];
  const days = [];
  for (let i = 0; i < 6; i++) {
    days.push({
      day: i + 1,
      title: DAY_TITLES[weakest][i],
      minutes: 6,
      items: [main[i % 4], main[(i + 1) % 4], side[i % 4]],
    });
  }
  days.push({
    day: 7,
    title: 'Re-test',
    minutes: 2,
    items: [['Sing the same song again', 'Use the same chorus you sang today and compare your score.']],
    retest: true,
  });
  return days;
}
