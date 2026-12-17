# Arcade

A local multiplayer arcade for the Competitive Gaming merit badge. Scouts join from
phones, tablets, or laptops on the same Wi-Fi. The instructor's laptop runs the server
and projects the host screen: game picker, live leaderboard, and every player's screen.

Works completely **offline** — only the travel router is needed.

## Before game night (needs internet once)

```bash
cd ~/repo/presentations
npm install        # also runs `bun install` in arcade/
```

## Run it

```bash
cd ~/repo/presentations
bun run start
```

This starts the slides (http://localhost:4000) and the arcade (port 3000) together.
Ctrl+C stops both. To run only the arcade: `cd arcade && bun run start`.

The terminal prints the join URL and a QR code. Open **http://localhost:3000/host**
on the laptop and put that window on the projector. The lobby shows a big QR code and
the URL for everyone to scan.

## Running a game

| Key | Button | What it does |
|---|---|---|
| click a picture | — | Choose a game. Everyone switches to it in **practice** mode. |
| `S` | Start round | 3 … 2 … 1 … GO! Scored round for everyone connected. |
| `E` | End round | Stop early and show results. |
| `P` | Practice | Back to practice for the same game. |
| `G` | Games | Show the game pictures (to switch games). |
| `L` | Lobby | Back to the big QR code. |
| `H` | — | Hide the toolbar for a clean projected view. |

Click a name in the leaderboard to rename (inappropriate names), move teams, or kick.

**Scoring:** each round's raw scores become placement points — last place gets 1, each
place above gets +1, and the top three get +5 / +3 / +1 bonus. Totals add up across
rounds. "Reset scores" zeroes everything.

Solo games give everyone the **same seed**, so all players get identical pieces,
mazes, and obstacles.

## Network tips

- Use your own travel router. Venue Wi-Fi often blocks devices from reaching each other.
- The join address is picked automatically (Wi-Fi over Docker bridges) and rechecked
  every 5 seconds. Wrong one? Pick another in the toolbar dropdown, or start with
  `ARCADE_HOST=192.168.8.100 bun run start`. `PORT=8080` changes the port.
- Allow incoming TCP port 3000 in the laptop firewall (e.g. `sudo ufw allow 3000/tcp`).
- Phones may complain "no internet" and try to switch networks: choose **stay
  connected** / "use this network anyway", and turn off mobile data if it keeps
  switching.
- Players who lose connection (phone sleeps) rejoin automatically with their name and
  points.

## Testing

```bash
cd arcade
bun test                 # game logic, scoring, address picking
bun run bots 30          # 30 simulated players against a running server
```

## Adding games

See [GAMES.md](GAMES.md).
