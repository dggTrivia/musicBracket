export function roundTitle(round: number, total: number) {
  switch (total - round) {
    case 1:
      return "Final";
    case 2:
      return "Semifinals";
    case 3:
      return "Quarterfinals";
    default:
      return `Round ${round + 1}`;
  }
}
