// Made once with Stockfish 19 (lite), search depth 12, for every legal move of each
// moment: position | Black's last move | the move played in the game | the engine's choice |
// move:winning chances for White after it, in percent.
const SURVIVAL_GAMES = [
  {
    title: { en: 'Opera Game, Paris, 1858', ru: 'Оперная партия, Париж, 1858' },
    author: { en: 'Morphy', ru: 'Морфи' },
    moments: [
      'rn2kb1r/ppp1qppp/5n2/4p3/2B1P3/1Q6/PPP2PPP/RNB1K2R w KQkq - 4 8|d8e7|b1c3|b3b7|b3b7:76 b1c3:68 c1g5:59 e1g1:65 c1e3:59 c1d2:61 b1d2:62 b1a3:52 e1d1:52 f2f3:59 a2a4:57 a2a3:58 b3h3:54 h2h3:58 h2h4:57 g2g3:57 b3a4:50 b3f3:58 c2c3:57 c4d5:48 c4e2:55 e1e2:60 c4d3:56 e1f1:52 b3d3:54 h1f1:55 c4f1:53 h1g1:55 g2g4:55 b3e3:54 f2f4:56 b3b5:47 c4b5:51 b3g3:46 b3c3:45 b3a3:39 c1h6:25 e1d2:39 c1f4:27 c4f7:62 c4e6:13 c4a6:10 b3b6:7 b3b4:6',
      'rn2kb1r/p3qppp/2p2n2/1p2p1B1/2B1P3/1QN5/PPP2PPP/R3K2R w KQkq - 0 10|b7b5|c3b5|c3b5|c3b5:77 c4b5:58 c4d5:51 c4e2:51 c4d3:51 c4f1:48 c3d5:26 g5f6:67 b3b5:20 e1c1:24 a2a3:18 a1d1:19 f2f4:17 e1g1:17 h2h3:15 h2h4:15 g5e3:17 c4f7:16 g5h4:16 c3e2:14 f2f3:16 g2g3:14 a2a4:14 g2g4:17 c3a4:15 g5d2:15 e1d1:14 c3b1:15 a1b1:15 g5c1:13 h1f1:15 e1e2:17 h1g1:14 a1c1:13 c3d1:16 b3a3:13 e1f1:15 e1d2:13 g5h6:8 g5f4:10 c4e6:11 b3b4:10 b3a4:11',
      'r3kb1r/p2nqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/R3K2R w KQkq - 1 12|b8d7|e1c1|e1c1|e1c1:91 b5c6:43 g5f6:80 a1d1:65 e1g1:65 b3a4:34 b5a4:36 g5e3:48 h2h4:37 f2f3:48 b3c4:35 e1d1:36 a2a3:52 h2h3:35 a2a4:37 b3c3:36 f2f4:44 b3h3:7 a1b1:28 c2c3:55 g5h4:38 a1c1:28 b3d3:48 e1e2:46 g5d2:38 g2g3:36 b3e3:7 b3f3:7 b3g3:8 g2g4:30 h1f1:37 e1f1:42 h1g1:34 b5a6:23 c2c4:35 b5c4:29 g5c1:24 b5e2:23 b5d3:26 b5d7:24 b5f1:23 b3d5:13 g5f4:25 b3a3:18 g5h6:15 b3f7:11 e1d2:28 b3e6:5 b3b4:1',
      '4kb1r/p2rqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2K4R w k - 0 14|d8d7|h1d1|h1d1|h1d1:92 b3a4:65 b5c6:50 b5a4:59 b3h3:42 h2h4:60 h1e1:57 b3c3:68 h2h3:57 c1b1:61 a2a3:61 a2a4:50 g5h4:62 f2f4:61 f2f3:59 g5e3:47 g2g3:59 h1g1:58 b3g3:47 b3c4:68 h1f1:59 g2g4:56 c2c3:59 b3d3:45 g5d2:42 c2c4:62 b3f3:50 g5f6:69 b3e3:43 b5d7:65 g5f4:20 b5a6:28 g5h6:19 b5c4:26 b5e2:28 b5d3:28 b3a3:14 b5f1:25 b3d5:17 b3b4:6 b3f7:6 b3e6:6',
      '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16|f6d7|b3b8|b3b8|b3b7:70 b3b5:63 b3a4:46 d1d5:51 b3d5:27 b3e6:40 b3d3:40 d1d3:33 g5e3:38 b3c3:73 c2c3:29 a2a3:22 f2f3:30 h2h4:26 g5d2:30 h2h3:26 d1d2:20 f2f4:16 g5h4:20 c1b1:27 g2g3:25 a2a4:21 g2g4:18 c2c4:35 c1d2:29 d1d7:50 b3g3:26 b3e3:24 g5f4:11 b3f3:29 g5d8:11 g5f6:10 d1h1:21 d1e1:21 d1g1:20 d1f1:23 b3h3:17 g5h6:12 g5e7:9 d1d6:7 d1d4:11 b3c4:1 b3b8:100 b3a3:3 b3b6:2 b3b4:2',
    ],
  },
  {
    title: { en: 'The Immortal Game, London, 1851', ru: 'Бессмертная партия, Лондон, 1851' },
    author: { en: 'Anderssen', ru: 'Андерсен' },
    moments: [
      'rnb1kb1r/p1pp1ppp/7q/1B5n/4Pp2/3P1N2/PPP3PP/RNBQ1K1R w kq - 1 8|f6h5|f3h4|h1g1|g2g4:35 b1c3:51 b5a4:44 d3d4:44 b5c4:47 d1e1:47 d1e2:10 a2a4:42 e4e5:40 c1d2:44 f1e1:51 b1d2:43 a2a3:39 b2b3:40 d1d2:45 c2c4:41 b1a3:34 h1g1:54 c2c3:35 g2g3:22 f3d4:32 f1g1:19 f3e5:38 h2h3:16 f3g1:42 h2h4:18 f3e1:34 f3h4:44 f1e2:51 f1f2:18 b2b4:35 f3d2:9 c1f4:13 b5d7:11 f3g5:15 b5c6:9 b5a6:10 c1e3:7',
      'rnb1kb1r/p2p1ppp/2p5/1B3Nqn/4Pp2/3P4/PPP3PP/RNBQ1K1R w kq - 0 10|c7c6|g2g4|b5a4|b5c4:37 b5a4:53 g2g4:39 h2h4:46 b1c3:43 b1a3:23 g2g3:31 a2a4:34 d1f3:35 c2c4:25 f5g3:23 c1d2:31 h1g1:39 d3d4:24 b1d2:19 a2a3:26 d1e2:26 f1e1:17 c2c3:18 d1d2:26 d1e1:24 b2b3:21 f1g1:20 b2b4:22 b5c6:19 f1f2:18 f5d4:17 h2h3:20 e4e5:14 b5a6:18 d1h5:10 f5g7:13 c1e3:8 d1g4:2 f5d6:9 f5h4:8 f5h6:9 f5e7:8 f5e3:8 c1f4:11 f1e2:4',
      'rnb1kb1r/p2p1ppp/5n2/1p3Nq1/4PpP1/3P4/PPP4P/RNBQ1KR1 w kq - 0 12|c6b5|h2h4|h2h4|h2h4:65 e4e5:29 b1c3:44 d1f3:41 a2a4:33 h2h3:29 b1a3:44 d1d2:28 b1d2:39 c2c4:29 d1e1:26 d1e2:31 c1d2:30 a2a3:30 d3d4:22 g1g2:32 b2b3:25 b2b4:25 c2c3:21 f1e1:23 f5d4:12 g1h1:11 f1e2:23 f1g2:13 g1g3:28 f1f2:17 f5g7:8 f5g3:14 c1e3:10 f5h6:9 f5h4:7 f5d6:6 f5e7:6 f5e3:4 c1f4:7',
      'rnb1kb1r/p2p1ppp/5n2/1p3NqP/4PpP1/3P4/PPP5/RNBQ1KR1 w kq - 1 14|g6g5|d1f3|d1f3|e4e5:36 b1c3:36 d1f3:62 a2a4:28 d1d2:21 b1d2:44 d1e2:27 c2c4:24 d1e1:27 b1a3:31 h5h6:21 a2a3:22 c1d2:21 d3d4:19 g1g2:19 b2b3:18 b2b4:25 g1h1:16 c2c3:22 f1e1:17 f1e2:16 f5d4:15 f1g2:11 g1g3:21 f1f2:13 f5g7:16 f5h6:10 f5g3:13 f5h4:7 c1e3:7 f5e7:7 f5d6:6 f5e3:5 c1f4:7',
      'rnb1kbnr/p2p1ppp/5q2/1p3N1P/4PBP1/3P1Q2/PPP5/RN3KR1 w kq - 1 16|g5f6|b1c3|b1c3|e4e5:50 b1c3:73 b1d2:58 d3d4:57 a2a4:36 c2c3:53 a2a3:23 g4g5:29 f1g2:58 c2c4:27 b1a3:36 f3e3:27 f1e2:40 g1g2:22 f3g3:61 f3f2:30 h5h6:50 f3e2:23 f4c1:39 f4g3:35 f1f2:44 f4h2:29 f3d1:40 f4d2:42 f4e3:40 f4c7:25 f1e1:23 g1g3:22 f3h3:23 g1h1:25 f5e3:28 f3g2:22 f3h1:19 b2b3:20 b2b4:23 f5g3:17 f4b8:33 f4d6:23 f5g7:24 f5d4:16 f5h4:17 f4g5:22 f5h6:22 f5d6:8 f4e5:16 f4h6:20 f5e7:12',
    ],
  },
  {
    title: { en: 'The Evergreen Game, Berlin, 1852', ru: 'Вечнозелёная партия, Берлин, 1852' },
    author: { en: 'Anderssen', ru: 'Андерсен' },
    moments: [
      'r1b1k1nr/pppp1ppp/2n3q1/b3P3/2B5/1QPp1N2/P4PPP/RNB2RK1 w kq - 1 10|f6g6|f1e1|f1d1|f3h4:45 f1e1:51 c1a3:52 b1d2:46 f1d1:54 b1a3:49 a2a4:47 h2h3:49 c4d5:36 h2h4:44 g1h1:43 c1f4:49 c1e3:45 b3a4:45 c1b2:46 c1g5:46 b3a3:44 b3b5:30 c1d2:40 g2g3:36 a2a3:40 b3b2:36 b3d1:51 c4b5:44 f3g5:43 f3d4:34 f3e1:27 e5e6:29 f3d2:31 c4d3:11 c4f7:10 b3b4:8 c4a6:9 b3b7:4 c1h6:8 c4e6:7 b3b6:4 g2g4:4 b3c2:3',
      'r1b1k2r/p1ppnppp/2n3q1/bp2P3/2B5/BQPp1N2/P4PPP/RN2R1K1 w kq - 0 12|b7b5|b3b5|b3b5|b3b5:56 c4b5:56 c4d5:30 a3e7:29 f3h4:13 c4d3:15 b1d2:17 e5e6:14 h2h4:11 c4f7:12 a3d6:9 e1e4:12 f3d4:7 h2h3:12 g2g3:9 e1e3:10 e1f1:8 f3d2:10 f3g5:5 e1c1:7 b3a4:6 c4e6:7 a3b4:9 a3c1:8 g1f1:9 g1h1:9 b3b4:4 e1d1:9 a3c5:8 e1e2:5 b3d1:12 b3b2:10 b3c2:1 g2g4:2 a3b2:7',
      '1rb1k2r/p1ppnppp/2n3q1/bQ2P3/2B5/B1Pp1N2/P4PPP/RN2R1K1 w k - 1 13|a8b8|b5a4|b5a4|b5c5:16 b5a4:56 f3h4:33 b5b3:14 e5e6:13 c4d3:15 a3e7:10 b5b8:13 b5a5:9 b5c6:10 b5b2:10 f3d4:8 b1d2:14 b5d5:10 c4f7:14 h2h4:11 h2h3:11 e1d1:13 e1e3:12 g2g3:13 b5b4:6 e1e4:6 a3d6:6 g1f1:12 a3c1:10 e1f1:10 g1h1:11 a3b4:6 f3d2:11 b5b7:6 e1c1:8 f3g5:8 b5b6:4 b5a6:7 a3c5:9 c4b3:4 g2g4:2 a3b2:8 c4d5:6 e1e2:6 c4e6:4',
      '1r2k2r/pbppnppp/1bn3q1/4P3/Q1B5/B1Pp1N2/P2N1PPP/R3R1K1 w k - 5 15|c8b7|d2e4|d2e4|d2e4:65 a1b1:58 a1d1:64 f3h4:62 e1e4:59 a4b3:45 h2h3:58 h2h4:56 g1f1:54 g1h1:53 a4b5:54 c4b3:52 a1c1:54 a4d1:57 d2b3:45 g2g3:51 c4b5:50 d2f1:58 c4a6:43 e1d1:32 e1b1:28 a3e7:60 e1f1:37 a3c1:47 a3b4:40 a3b2:43 e1c1:24 d2b1:37 e5e6:40 e1e3:29 g2g4:14 c4d3:21 c4f7:20 a3d6:14 f3d4:9 f3g5:25 a3c5:12 a4c6:12 c4d5:13 a4b4:8 a4a7:8 a4a6:10 c4e6:8 a4a5:5 e1e2:8 a4c2:7',
      '1r2k2r/pbppnppp/1bn5/4Pq2/Q1B1N3/B1Pp1N2/P4PPP/R3R1K1 w k - 7 16|g6f5|c4d3|e4g3|c4d3:83 a3d6:54 a1b1:66 a1d1:78 f3h4:65 e4g3:83 e4c5:65 h2h3:57 h2h4:59 e4g5:69 a4b3:54 a3c5:55 f3g5:30 a4b5:61 g1h1:63 c4b3:63 a3e7:67 g1f1:63 a4d1:70 a1c1:66 e5e6:50 c4b5:65 e4d2:53 a3c1:50 c4a6:53 f3d4:24 e4d6:52 a3b2:47 f3d2:36 e1e3:39 e4f6:19 c4f7:34 a4c6:11 a4b4:5 a4a7:11 g2g3:8 e1d1:42 c4d5:21 a3b4:18 e1b1:42 a4a6:16 e1f1:52 a4a5:7 c4e6:10 e1c1:44 g2g4:2 e1e2:16 a4c2:9',
    ],
  },
].map((game) => ({
  ...game,
  moments: game.moments.map((line) => {
    const [fen, last, played, top, scores] = line.split('|');
    const ev = Object.fromEntries(scores.split(' ').map((s) => s.split(':')).map(([m, v]) => [m, Number(v)]));
    const best = Math.max(...Object.values(ev));
    return { fen, last, played, top, ev, best, ok: Object.values(ev).filter((v) => best - v <= SURVIVAL_LIMIT).length };
  }),
}));
