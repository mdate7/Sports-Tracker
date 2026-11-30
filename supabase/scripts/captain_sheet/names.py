# Jack's sheet name -> the player's display_name in the app (GCOBAFC).
# Confirmed with Mihir 30 Nov 2026. Names not listed here and not already in
# the app are created as new players under Jack's spelling.
APP_NAME = {
    "Luff": "Jake Luff", "Kaye": "Chris Kaye", "Kirchner": "Jack Kirchner", "Kirch": "Jack Kirchner",
    "Bradly": "Matt Bradly", "Shepherd": "Harry Shepherd", "Shep": "Harry Shepherd", "Dormor": "Dormor",
    "F Daintith": "Freddie Daintith", "Freddie": "Freddie Daintith", "J Daintith": "Jimmy Daintith", "Jimmy": "Jimmy Daintith",
    "MacCoughlan": "John MacCoughlan", "Ray": "Will Ray", "Will Ray": "Will Ray", "Perry": "David Perry",
    "Cooper-Rendu": "Fred Cooper-Rendu", "FCR": "Fred Cooper-Rendu", "Fred": "Fred Cooper-Rendu",
    "Copsey": "Ewan Copsey", "Bullman": "Andrew Bullman", "Andrew": "Andrew Bullman", "Philpott": "Philpott",
    "Whear": "George Whear", "Nightingale": "Sam Nightingale", "Holley": "Oliver Holley", "Cuin": "Jamie Cuin",
    "Gray": "Ross Gray", "MacNaughton": "Euan McNaughton", "McNaughton": "Euan McNaughton", "Macnaughton": "Euan McNaughton",
    "Euan": "Euan McNaughton", "Robbie": "Robbie", "Clacy": "Robbie", "Brodrick-Clacy": "Robbie",
    "Sidwell": "Sidwell", "Mussert": "Luke Mussert", "Evenden": "Bradley Evenden", "Graham": "Louis Graham",
    "Begg": "Callum Begg", "Lavelle": "Ed Lavelle", "McDonald": "Andrew McDonald", "Gosnold": "Ollie Gosnold",
    "Ollie": "Ollie Gosnold", "Fergus": "Fergus", "Idris": "Idris", "Joshua": "Joshua", "Rees": "Rees",
    "Tardelli-Reid": "Tardelli-Reid", "Reid": "Tardelli-Reid",
    "Thompson": "Charlie", "Charlie": "Charlie", "Broadbridge": "Tom", "Tom": "Tom", "Wilson": "Dan",
    "Jenkins": "Ross", "Legg": "Rafe", "Cooper": "Adam", "Adam": "Adam", "Parr": "Sammy", "Sammy": "Sammy",
    "Date": "Mihir", "Mihir": "Mihir", "McKay": "Aidan", "Mckay": "Aidan", "Hayes": "Finn",
    "Breedon": "Harry Brendon",
}
# Where a name means someone else in a particular season.
SEASON_NAME = {
    "24/25": {"Brad": "Bradley Evenden"},   # MOTM at Brent (A) 6-1: Evenden's hat-trick
    "26/27": {"Daintith": "Freddie Daintith", "Freddie": "Freddie Daintith"},
}
# Ambiguous on its own (two Daintiths in 23/24): left unassigned.
UNKNOWN = {"Daintith"}

def app_name(name, season):
    if name is None: return None
    if name in SEASON_NAME.get(season, {}): return SEASON_NAME[season][name]
    if name in UNKNOWN: return None
    return APP_NAME.get(name, name)

APP_PLAYERS = set("""Jake Luff|Chris Kaye|Tom|Jack Kirchner|Dan|Mihir|Matt Bradly|Harry Shepherd|Dormor|Ross|Charlie|Freddie Daintith|Adam|Rafe|John MacCoughlan|Will Ray|David Perry|Fred Cooper-Rendu|Ewan Copsey|Andrew Bullman|Philpott|George Whear|Sam Nightingale|Oliver Holley|Jimmy Daintith|Jamie Cuin|Ross Gray|Euan McNaughton|Robbie|Sidwell|Luke Mussert|Bradley Evenden|Aidan|Harry Brendon|Louis Graham|Callum Begg|Ed Lavelle|Andrew McDonald|Ollie Gosnold|Sammy|Kieran|Chester|Kris|Bayley|Fergus|Finn|Idris|Jacob|John|Joshua|Rees|Scott|Tardelli-Reid|Toby|Yoof""".split("|"))
