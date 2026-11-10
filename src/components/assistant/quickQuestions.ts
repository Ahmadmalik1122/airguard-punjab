/** Curated prompts shown in the AirGuard AI popup. */

export const QUICK_QUESTIONS: string[] = [
  "What's the current AQI in Lahore?",
  'Which division has the worst air quality?',
  "What is tomorrow's AQI forecast?",
  'Compare Lahore and Multan air quality.',
  'What is PM2.5 and why is it harmful?',
  'Which divisions have good air quality?',
  'What are the current PM2.5 and PM10 levels?',
  "Give me health recommendations for today's air quality.",
  'Show the air quality status of all 10 divisions.',
  'How has air quality changed in the last 24 hours?',
]

export interface QuickAction {
  label: string
  prompt: string
}

export const QUICK_ACTIONS: QuickAction[] = [
  { label: 'AQI Forecast', prompt: "What is tomorrow's AQI forecast?" },
  {
    label: 'Health Tips',
    prompt: "Give me health recommendations for today's air quality.",
  },
  { label: 'Compare Divisions', prompt: 'Compare Lahore and Multan air quality.' },
  {
    label: 'Punjab Air Quality',
    prompt: 'Show the air quality status of all 10 divisions.',
  },
]
