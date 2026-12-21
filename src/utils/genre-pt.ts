const GENRE_PT: Record<string, string> = {
  Shooter: 'Tiro',
  'Role-playing (RPG)': 'RPG',
  Platform: 'Plataforma',
  Adventure: 'Aventura',
  Puzzle: 'Quebra-cabeça',
  Strategy: 'Estratégia',
  'Real Time Strategy (RTS)': 'Estratégia em tempo real',
  'Turn-based strategy (TBS)': 'Estratégia por turnos',
  Tactical: 'Tática',
  Racing: 'Corrida',
  Fighting: 'Luta',
  Simulator: 'Simulação',
  Sport: 'Esporte',
  Arcade: 'Arcade',
  Indie: 'Indie',
  "Hack and slash/Beat 'em up": 'Ação e combate',
  'Visual Novel': 'Visual novel',
  'Point-and-click': 'Point-and-click',
  'Card & Board Game': 'Cartas e tabuleiro',
  MOBA: 'MOBA',
  Music: 'Música',
  'Quiz/Trivia': 'Perguntas e respostas',
  Pinball: 'Pinball'
}

export function genreToPt(name: string): string {
  return GENRE_PT[name] ?? name
}
