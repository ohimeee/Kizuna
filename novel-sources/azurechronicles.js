// Azure Chronicles (azurechronicles.com) — translated web novels, coin-paywalled chapters that
// turn free on a per-novel release schedule.
//
// There is no LNReader plugin for this site, and it is a custom WordPress theme (azurechronicles-2.1,
// "ac-" class prefix) rather than Madara or another known one, so every selector below was
// taken straight from the live HTML. No Cloudflare challenge / anti-bot: plain OkHttp requests
// get the full pages.
//
// Layout of the site, as used here:
//   * Catalogue: /series/ (28 novels per page, /series/page/N/), server-rendered. The same page
//     reads its filters from the query string, which is what the site's own filter bar does
//     (it just re-requests via admin-ajax): `q`, `genre[]`, `type`, `status`, `sort`
//     (rating | views | oldest | title | chapters; empty = newest). Verified that q + filters
//     combine and that paging goes through /series/page/N/?... .
//   * /latest/ (and /latest/page/N/) is the recently-updated feed, cards are `.hc-card`.
//   * /popular-series/ is NOT used for Popular: it is a fixed top-18 with no paging, so Popular
//     here is the catalogue sorted by views instead.
//   * Novel page /novel/{slug}/ carries title, cover, genres, status and synopsis, but its chapter
//     list is only the first 100 rows (the rest is behind a nonce-protected admin-ajax pager). The
//     site's own public REST API gives the whole list, so chapterList() uses that:
//     /wp-json/azurechronicles/v2/novels/{id}/chapters?per_page=100&order=asc&page=N
//     where {id} is the WordPress post id (the novel page's <body class="... postid-{id}">).
//     That API is listed in the site's wp-json index, needs no auth, and has no chapter URLs, so
//     URLs are built as /novel/{slug}/chapter-{chapter_number}/ (checked against the hrefs on the
//     novel page itself). If the API ever fails, chapterList() falls back to the 100 rows on the
//     novel page rather than returning nothing.
//   * Chapter page /novel/{slug}/chapter-{n}/: free chapters render the body in
//     `#ac-chapter-prose`. Paywalled chapters (coin_price > 0, `is_free: false`) render only a
//     "This chapter is locked" gate with no preview text at all, and the REST endpoint answers
//     403, so chapterContent() returns "" for those - the reader shows its own "may be locked"
//     message - and chapterList() flags them with `locked: true`.
//
// Author: the site has no author field on any novel (the API's `author` is empty for all 372
// catalogue entries), so novelDetails() leaves it out rather than guessing; "Translator" is the
// scanlation team, not the author.

Register(JSON.stringify({
  id: "azurechronicles",
  name: "Azure Chronicles",
  lang: "en",
  baseUrl: "https://azurechronicles.com",
  version: "1.1.0",
  supportsLatest: true,
  iconUrl: "https://azurechronicles.com/wp-content/uploads/2026/07/cropped-AZURECHRONICLES-LOGO-1-192x192.png",
  // Option values are the exact <option value>s of the filter bar on /series/ (read 2026-12-28).
  // Genres and tags take several, and list novels with any of them.
  filters: [
    {
      // The site's default (no value) is "Newest", which is what "Any" gives.
      id: "sort",
      name: "Sort by",
      options: [
        { label: "Rating", value: "rating" },
        { label: "Views", value: "views" },
        { label: "Oldest", value: "oldest" },
        { label: "Title A-Z", value: "title" },
        { label: "Chapters", value: "chapters" },
      ],
    },
    {
      id: "type",
      name: "Type",
      options: [
        { label: "Light Novel", value: "light-novel" },
        { label: "Novel", value: "novel" },
      ],
    },
    {
      id: "status",
      name: "Status",
      options: [
        { label: "Ongoing", value: "ongoing" },
        { label: "Completed", value: "completed" },
      ],
    },
    {
      id: "genre",
      name: "Genres",
      type: "multi",
      hint: "Novels with any of these",
      options: [
        { label: "Action", value: "action" },
        { label: "Adult", value: "adult" },
        { label: "Adventure", value: "adventure" },
        { label: "Comedy", value: "comedy" },
        { label: "Drama", value: "drama" },
        { label: "Ecchi", value: "ecchi" },
        { label: "Fantasy", value: "fantasy" },
        { label: "Gender Bender", value: "gender-bender" },
        { label: "Harem", value: "harem" },
        { label: "Historical", value: "historical" },
        { label: "Horror", value: "horror" },
        { label: "Josei", value: "josei" },
        { label: "Martial Arts", value: "martial-arts" },
        { label: "Mature", value: "mature" },
        { label: "Mecha", value: "mecha" },
        { label: "Misunderstandings", value: "misunderstandings" },
        { label: "Mystery", value: "mystery" },
        { label: "Psychological", value: "psychological" },
        { label: "Romance", value: "romance" },
        { label: "School Life", value: "school-life" },
        { label: "Sci-fi", value: "sci-fi" },
        { label: "Seinen", value: "seinen" },
        { label: "Shoujo", value: "shoujo" },
        { label: "Shoujo Ai", value: "shoujo-ai" },
        { label: "Shounen", value: "shounen" },
        { label: "Shounen Ai", value: "shounen-ai" },
        { label: "Slice of Life", value: "slice-of-life" },
        { label: "Supernatural", value: "supernatural" },
        { label: "Tragedy", value: "tragedy" },
        { label: "Wuxia", value: "wuxia" },
        { label: "Xianxia", value: "xianxia" },
        { label: "Xuanhuan", value: "xuanhuan" },
        { label: "Yuri", value: "yuri" },
      ],
    },
    {
      id: "tag",
      name: "Tags",
      type: "multi",
      hint: "Novels with any of these",
      options: [
        { label: "Capable woman", value: "capable-woman" },
        { label: "Ability Steal", value: "ability-steal" },
        { label: "Abusive Characters", value: "abusive-characters" },
        { label: "Adapted to Manhwa", value: "adapted-to-manhwa" },
        { label: "Alchemy", value: "alchemy" },
        { label: "Alternate World", value: "alternate-world" },
        { label: "Antihero Protagonist", value: "antihero-protagonist" },
        { label: "Aristocracy", value: "aristocracy" },
        { label: "Army", value: "army" },
        { label: "Army Building", value: "army-building" },
        { label: "Arranged Marriage", value: "arranged-marriage" },
        { label: "Artifacts", value: "artifacts" },
        { label: "Assassins", value: "assassins" },
        { label: "Battle Academy", value: "battle-academy" },
        { label: "Battle Competition", value: "battle-competition" },
        { label: "Beasts", value: "beasts" },
        { label: "Brainwashing", value: "brainwashing" },
        { label: "Brotherhood", value: "brotherhood" },
        { label: "Bullying", value: "bullying" },
        { label: "Business Management", value: "business-management" },
        { label: "Calm Protagonist", value: "calm-protagonist" },
        { label: "Character Growth", value: "character-growth" },
        { label: "Cheats", value: "cheats" },
        { label: "Childcare", value: "childcare" },
        { label: "Clan Building", value: "clan-building" },
        { label: "Clever Protagonist", value: "clever-protagonist" },
        { label: "Comedic Undertone", value: "comedic-undertone" },
        { label: "Contracts", value: "contracts" },
        { label: "Corruption", value: "corruption" },
        { label: "Crime", value: "crime" },
        { label: "Criminals", value: "criminals" },
        { label: "Cruel Characters", value: "cruel-characters" },
        { label: "Cultivation", value: "cultivation" },
        { label: "Cunning Protagonist", value: "cunning-protagonist" },
        { label: "Dark", value: "dark" },
        { label: "Death", value: "death" },
        { label: "Death of Loved Ones", value: "death-of-loved-ones" },
        { label: "Demons", value: "demons" },
        { label: "Depictions of Cruelty", value: "depictions-of-cruelty" },
        { label: "Determined Protagonist", value: "determined-protagonist" },
        { label: "Dishonest Protagonist", value: "dishonest-protagonist" },
        { label: "Divorce", value: "divorce" },
        { label: "Dragons", value: "dragons" },
        { label: "Dreams", value: "dreams" },
        { label: "Eidetic Memory", value: "eidetic-memory" },
        { label: "Elves", value: "elves" },
        { label: "Empires", value: "empires" },
        { label: "Enemies Become Lovers", value: "enemies-become-lovers" },
        { label: "European Ambience", value: "european-ambience" },
        { label: "Evil Gods", value: "evil-gods" },
        { label: "Evil Organizations", value: "evil-organizations" },
        { label: "Fallen Nobility", value: "fallen-nobility" },
        { label: "Familial Love", value: "familial-love" },
        { label: "Family", value: "family" },
        { label: "Family Conflict", value: "family-conflict" },
        { label: "Fast Learner", value: "fast-learner" },
        { label: "Female Protagonist", value: "female-protagonist" },
        { label: "Found Family", value: "found-family" },
        { label: "Friendship", value: "friendship" },
        { label: "Futuristic Setting", value: "futuristic-setting" },
        { label: "Generals", value: "generals" },
        { label: "Genius Protagonist", value: "genius-protagonist" },
        { label: "Ghosts", value: "ghosts" },
        { label: "Godly Powers", value: "godly-powers" },
        { label: "Guilds", value: "guilds" },
        { label: "Handsome Male Lead", value: "handsome-male-lead" },
        { label: "Hard-Working Protagonist", value: "hard-working-protagonist" },
        { label: "Harsh Training", value: "harsh-training" },
        { label: "Heroes", value: "heroes" },
        { label: "Hidden Abilities", value: "hidden-abilities" },
        { label: "Hiding True Abilities", value: "hiding-true-abilities" },
        { label: "Hiding True Identity", value: "hiding-true-identity" },
        { label: "Hunters", value: "hunters" },
        { label: "Immortals", value: "immortals" },
        { label: "Kingdom Building", value: "kingdom-building" },
        { label: "Kingdoms", value: "kingdoms" },
        { label: "Knights", value: "knights" },
        { label: "Lawyers", value: "lawyers" },
        { label: "Leadership", value: "leadership" },
        { label: "Loyal Subordinates", value: "loyal-subordinates" },
        { label: "Magic", value: "magic" },
        { label: "Magic Beasts", value: "magic-beasts" },
        { label: "Male to Female", value: "male-to-female" },
        { label: "Management", value: "management" },
        { label: "Manipulative Characters", value: "manipulative-characters" },
        { label: "Marriage", value: "marriage" },
        { label: "Master-Disciple Relationship", value: "master-disciple-relationship" },
        { label: "Master-Servant Relationship", value: "master-servant-relationship" },
        { label: "Medieval", value: "medieval" },
        { label: "Mercenaries", value: "mercenaries" },
        { label: "Military", value: "military" },
        { label: "Modern Day", value: "modern-day" },
        { label: "Monster Tamer", value: "monster-tamer" },
        { label: "Monsters", value: "monsters" },
        { label: "Multiple Identities", value: "multiple-identities" },
        { label: "Multiple POV", value: "multiple-pov" },
        { label: "Multiple Timelines", value: "multiple-timelines" },
        { label: "Murders", value: "murders" },
        { label: "Mysterious Past", value: "mysterious-past" },
        { label: "Mystery Solving", value: "mystery-solving" },
        { label: "Mythology", value: "mythology" },
        { label: "Near-Death Experience", value: "near-death-experience" },
        { label: "Necromancer", value: "necromancer" },
        { label: "Nobles", value: "nobles" },
        { label: "Orphans", value: "orphans" },
        { label: "Overpowered Protagonist", value: "overpowered-protagonist" },
        { label: "Past Plays a Big Role", value: "past-plays-a-big-role" },
        { label: "Past Trauma", value: "past-trauma" },
        { label: "Pets", value: "pets" },
        { label: "Poisons", value: "poisons" },
        { label: "Politics", value: "politics" },
        { label: "Poor Protagonist", value: "poor-protagonist" },
        { label: "Power Struggle", value: "power-struggle" },
        { label: "Precognition", value: "precognition" },
        { label: "Proactive Protagonist", value: "proactive-protagonist" },
        { label: "Rebellion", value: "rebellion" },
        { label: "Regression", value: "regression" },
        { label: "Reincarnation", value: "reincarnation" },
        { label: "Revenge", value: "revenge" },
        { label: "Righteous Protagonist", value: "righteous-protagonist" },
        { label: "Romantic Subplot", value: "romantic-subplot" },
        { label: "Royalty", value: "royalty" },
        { label: "Ruthless Protagonist", value: "ruthless-protagonist" },
        { label: "Schemes And Conspiracies", value: "schemes-and-conspiracies" },
        { label: "Second Chance", value: "second-chance" },
        { label: "Secret Identity", value: "secret-identity" },
        { label: "Secret Organizations", value: "secret-organizations" },
        { label: "Sect Development", value: "sect-development" },
        { label: "Sickly Characters", value: "sickly-characters" },
        { label: "Slaves", value: "slaves" },
        { label: "Soldiers", value: "soldiers" },
        { label: "Spear Wielder", value: "spear-wielder" },
        { label: "Special Abilities", value: "special-abilities" },
        { label: "Spirits", value: "spirits" },
        { label: "Strategic Battles", value: "strategic-battles" },
        { label: "Strategist", value: "strategist" },
        { label: "Sudden Strength Gain", value: "sudden-strength-gain" },
        { label: "Survival Game", value: "survival-game" },
        { label: "Sword And Magic", value: "sword-and-magic" },
        { label: "Sword Wielder", value: "sword-wielder" },
        { label: "SYSTEM", value: "system" },
        { label: "System Administrator", value: "system-administrator" },
        { label: "Time Loop", value: "time-loop" },
        { label: "Time Travel", value: "time-travel" },
        { label: "Torture", value: "torture" },
        { label: "Tragic Past", value: "tragic-past" },
        { label: "Transformation Ability", value: "transformation-ability" },
        { label: "Transmigration", value: "transmigration" },
        { label: "Underestimated Protagonist", value: "underestimated-protagonist" },
        { label: "Unique Weapons", value: "unique-weapons" },
        { label: "Vampires", value: "vampires" },
        { label: "Villainess Noble Girls", value: "villainess-noble-girls" },
        { label: "Wars", value: "wars" },
        { label: "Weak Protagonist", value: "weak-protagonist" },
        { label: "Weak to Strong", value: "weak-to-strong" },
        { label: "Witches", value: "witches" },
        { label: "Wizards", value: "wizards" },
        { label: "Younger Brothers", value: "younger-brothers" },
        { label: "Abandoned Children", value: "abandoned-children" },
        { label: "Absent Parents", value: "absent-parents" },
        { label: "Academy", value: "academy" },
        { label: "Academy Instructor", value: "academy-instructor" },
        { label: "Accelerated Growth", value: "accelerated-growth" },
        { label: "Adultery", value: "adultery" },
        { label: "Advanced Technology", value: "advanced-technology" },
        { label: "Adventurers", value: "adventurers" },
        { label: "Age Regression", value: "age-regression" },
        { label: "Agriculture", value: "agriculture" },
        { label: "Aliens", value: "aliens" },
        { label: "Amnesia", value: "amnesia" },
        { label: "Ancient China", value: "ancient-china" },
        { label: "Ancient Times", value: "ancient-times" },
        { label: "Androgynous Characters", value: "androgynous-characters" },
        { label: "Androids", value: "androids" },
        { label: "Angels", value: "angels" },
        { label: "Animal Rearing", value: "animal-rearing" },
        { label: "Anti-social Protagonist", value: "anti-social-protagonist" },
        { label: "Apocalypse", value: "apocalypse" },
        { label: "Appearance Changes", value: "appearance-changes" },
        { label: "Appearance Different from Actual Age", value: "appearance-different-from-actual-age" },
        { label: "Arrogant Characters", value: "arrogant-characters" },
        { label: "Artifact Crafting", value: "artifact-crafting" },
        { label: "Artificial Intelligence", value: "artificial-intelligence" },
        { label: "Artists", value: "artists" },
        { label: "Assassination Attempt", value: "assassination-attempt" },
        { label: "Assassinations", value: "assassinations" },
        { label: "Awakening", value: "awakening" },
        { label: "Award-winning Work", value: "award-winning-work" },
        { label: "Bandits", value: "bandits" },
        { label: "Barbarian Protagonist", value: "barbarian-protagonist" },
        { label: "Battle Arena", value: "battle-arena" },
        { label: "Battle Formations", value: "battle-formations" },
        { label: "Beast Companions", value: "beast-companions" },
        { label: "Beautiful Female Lead", value: "beautiful-female-lead" },
        { label: "Betrayal", value: "betrayal" },
        { label: "Blacksmith", value: "blacksmith" },
        { label: "Blacksmithing", value: "blacksmithing" },
        { label: "Bloodlines", value: "bloodlines" },
        { label: "Body Double", value: "body-double" },
        { label: "Body Modification", value: "body-modification" },
        { label: "Body Tempering", value: "body-tempering" },
        { label: "Bodyguards", value: "bodyguards" },
        { label: "Books", value: "books" },
        { label: "Boss-Subordinate Relationship", value: "boss-subordinate-relationship" },
        { label: "Broken Engagement", value: "broken-engagement" },
        { label: "Brutal Characters", value: "brutal-characters" },
        { label: "Businessmen", value: "businessmen" },
        { label: "Caring Protagonist", value: "caring-protagonist" },
        { label: "Cautio", value: "cautio" },
        { label: "Cautious Protagonist", value: "cautious-protagonist" },
        { label: "Celebrities", value: "celebrities" },
        { label: "Character Development", value: "character-development" },
        { label: "Charismatic Protagonist", value: "charismatic-protagonist" },
        { label: "Chat Rooms", value: "chat-rooms" },
        { label: "Chefs", value: "chefs" },
        { label: "Child Abuse", value: "child-abuse" },
        { label: "Child Protagonist", value: "child-protagonist" },
        { label: "Childhood Friends", value: "childhood-friends" },
        { label: "Childhood Memories", value: "childhood-memories" },
        { label: "Climbing the Tower", value: "climbing-the-tower" },
        { label: "Co-Workers", value: "co-workers" },
        { label: "Cohabitation", value: "cohabitation" },
        { label: "Cold Love Interests", value: "cold-love-interests" },
        { label: "Cold Protagonist", value: "cold-protagonist" },
        { label: "College/University", value: "college-university" },
        { label: "Comedic Undertones", value: "comedic-undertones" },
        { label: "Complex Family Relationships", value: "complex-family-relationships" },
        { label: "Comrades", value: "comrades" },
        { label: "Conditional Power", value: "conditional-power" },
        { label: "Confident Protagonist", value: "confident-protagonist" },
        { label: "Confinement", value: "confinement" },
        { label: "Conflicting Loyalties", value: "conflicting-loyalties" },
        { label: "Conspiracies", value: "conspiracies" },
        { label: "Contract Marriage", value: "contract-marriage" },
        { label: "Cooking", value: "cooking" },
        { label: "Corporate Politics", value: "corporate-politics" },
        { label: "Court Official", value: "court-official" },
        { label: "Crafting", value: "crafting" },
        { label: "Cross-dressing", value: "cross-dressing" },
        { label: "Cults", value: "cults" },
        { label: "Curses", value: "curses" },
        { label: "Cute Children", value: "cute-children" },
        { label: "Cyberpunk", value: "cyberpunk" },
        { label: "Dao Comprehension", value: "dao-comprehension" },
        { label: "Dead Protagonist", value: "dead-protagonist" },
        { label: "Debts", value: "debts" },
        { label: "Demon Lord", value: "demon-lord" },
        { label: "Demonic Cultivation Technique", value: "demonic-cultivation-technique" },
        { label: "Dense Protagonist", value: "dense-protagonist" },
        { label: "Detectives", value: "detectives" },
        { label: "Devoted Love Interests", value: "devoted-love-interests" },
        { label: "Different Social Status", value: "different-social-status" },
        { label: "Disabilities", value: "disabilities" },
        { label: "Discrimination", value: "discrimination" },
        { label: "Divination", value: "divination" },
        { label: "Divine Protection", value: "divine-protection" },
        { label: "Doctors", value: "doctors" },
        { label: "Dolls", value: "dolls" },
        { label: "Dolls/Puppets", value: "dolls-puppets" },
        { label: "Doting Love Interests", value: "doting-love-interests" },
        { label: "Doting Older Siblings", value: "doting-older-siblings" },
        { label: "Doting Parents", value: "doting-parents" },
        { label: "Dungeon Master", value: "dungeon-master" },
        { label: "Dungeons", value: "dungeons" },
        { label: "Dwarfs", value: "dwarfs" },
        { label: "Dwarves", value: "dwarves" },
        { label: "Dystopia", value: "dystopia" },
        { label: "Earth Invasion", value: "earth-invasion" },
        { label: "Easy Going Life", value: "easy-going-life" },
        { label: "Economics", value: "economics" },
        { label: "Elderly Protagonist", value: "elderly-protagonist" },
        { label: "Elemental Magic", value: "elemental-magic" },
        { label: "Emotionally Weak Protagonist", value: "emotionally-weak-protagonist" },
        { label: "Engineer", value: "engineer" },
        { label: "Eunuch", value: "eunuch" },
        { label: "Evil Protagonist", value: "evil-protagonist" },
        { label: "Evil Religions", value: "evil-religions" },
        { label: "Evolution", value: "evolution" },
        { label: "Exiled Protagonist", value: "exiled-protagonist" },
        { label: "Exorcism", value: "exorcism" },
        { label: "Fairies", value: "fairies" },
        { label: "Familiars", value: "familiars" },
        { label: "Family Business", value: "family-business" },
        { label: "FamilyStory", value: "familystory" },
        { label: "Famous Protagonist", value: "famous-protagonist" },
        { label: "Fantasy Creatures", value: "fantasy-creatures" },
        { label: "Fantasy World", value: "fantasy-world" },
        { label: "Farming", value: "farming" },
        { label: "Fast Cultivation", value: "fast-cultivation" },
        { label: "Father-Son Relationship", value: "father-son-relationship" },
        { label: "Financial Success", value: "financial-success" },
        { label: "Firearms", value: "firearms" },
        { label: "First-Person Narrator", value: "first-person-narrator" },
        { label: "Flashbacks", value: "flashbacks" },
        { label: "Folklore", value: "folklore" },
        { label: "Former Hero", value: "former-hero" },
        { label: "Former Top-Ranked Player", value: "former-top-ranked-player" },
        { label: "FormerDadRegrets", value: "formerdadregrets" },
        { label: "Fox Spirits", value: "fox-spirits" },
        { label: "Friends Become Enemies", value: "friends-become-enemies" },
        { label: "Game Elements", value: "game-elements" },
        { label: "Game Knowledge", value: "game-knowledge" },
        { label: "Game Ranking System", value: "game-ranking-system" },
        { label: "Gamers", value: "gamers" },
        { label: "Gangs", value: "gangs" },
        { label: "Gate to Another World", value: "gate-to-another-world" },
        { label: "Gender Bender", value: "gender-bender" },
        { label: "Gender Role Reversal", value: "gender-role-reversal" },
        { label: "Giants", value: "giants" },
        { label: "Goblins", value: "goblins" },
        { label: "Gods", value: "gods" },
        { label: "Golems", value: "golems" },
        { label: "Gore", value: "gore" },
        { label: "Grinding", value: "grinding" },
        { label: "Guns", value: "guns" },
        { label: "Hand-to-Hand Combat", value: "hand-to-hand-combat" },
        { label: "Hated Protagonist", value: "hated-protagonist" },
        { label: "Healers", value: "healers" },
        { label: "Heartwarming", value: "heartwarming" },
        { label: "Helpful Protagonist", value: "helpful-protagonist" },
        { label: "Herbalist", value: "herbalist" },
        { label: "Hero", value: "hero" },
        { label: "Hidden Identity", value: "hidden-identity" },
        { label: "Hospital", value: "hospital" },
        { label: "Hot-blooded Protagonist", value: "hot-blooded-protagonist" },
        { label: "Human Experimentation", value: "human-experimentation" },
        { label: "Human Weapon", value: "human-weapon" },
        { label: "Humanoid Protagonist", value: "humanoid-protagonist" },
        { label: "Illegitimate Child", value: "illegitimate-child" },
        { label: "Illegitimate Children", value: "illegitimate-children" },
        { label: "Imperial Harem", value: "imperial-harem" },
        { label: "Industrialization", value: "industrialization" },
        { label: "Inheritance", value: "inheritance" },
        { label: "Interdimensional Travel", value: "interdimensional-travel" },
        { label: "Introverted Protagonist", value: "introverted-protagonist" },
        { label: "Investigations", value: "investigations" },
        { label: "Ipus Protagonist", value: "ipus-protagonist" },
        { label: "Jack of All Trades", value: "jack-of-all-trades" },
        { label: "Jealousy", value: "jealousy" },
        { label: "Journey", value: "journey" },
        { label: "Kidnappings", value: "kidnappings" },
        { label: "Labyrinths", value: "labyrinths" },
        { label: "Lack of Common Sense", value: "lack-of-common-sense" },
        { label: "Lazy Protagonist", value: "lazy-protagonist" },
        { label: "Level System", value: "level-system" },
        { label: "Light Comedy", value: "light-comedy" },
        { label: "Limited Lifespan", value: "limited-lifespan" },
        { label: "Livestreaming", value: "livestreaming" },
        { label: "Living Abroad", value: "living-abroad" },
        { label: "Lonely Protagonist", value: "lonely-protagonist" },
        { label: "Long Separations", value: "long-separations" },
        { label: "Love Interest Falls in Love First", value: "love-interest-falls-in-love-first" },
        { label: "Love Rivals", value: "love-rivals" },
        { label: "Low-key Protagonist", value: "low-key-protagonist" },
        { label: "Loyal Subordinates Magic", value: "loyal-subordinates-magic" },
        { label: "Lucky Protagonist", value: "lucky-protagonist" },
        { label: "Mages", value: "mages" },
        { label: "Magic Academy", value: "magic-academy" },
        { label: "Magic Formations", value: "magic-formations" },
        { label: "Magic Research", value: "magic-research" },
        { label: "Magic Weapons", value: "magic-weapons" },
        { label: "Magical Girls", value: "magical-girls" },
        { label: "Magical Space", value: "magical-space" },
        { label: "Magical Technology", value: "magical-technology" },
        { label: "Male Protagonist", value: "male-protagonist" },
        { label: "Male Protagonists", value: "male-protagonists" },
        { label: "Mana", value: "mana" },
        { label: "Martial Arts", value: "martial-arts" },
        { label: "Mastermind Protagonist", value: "mastermind-protagonist" },
        { label: "Mature Protagonist", value: "mature-protagonist" },
        { label: "Medical Knowledge", value: "medical-knowledge" },
        { label: "Mentor Relationship", value: "mentor-relationship" },
        { label: "Mentors", value: "mentors" },
        { label: "Merchants", value: "merchants" },
        { label: "Mind Control", value: "mind-control" },
        { label: "Mistaken Identity", value: "mistaken-identity" },
        { label: "Misunderstandings", value: "misunderstandings" },
        { label: "MMORPG", value: "mmorpg" },
        { label: "Modern Fantasy", value: "modern-fantasy" },
        { label: "Modern Knowledge", value: "modern-knowledge" },
        { label: "Money Grubber", value: "money-grubber" },
        { label: "Monster Society", value: "monster-society" },
        { label: "Multiple Abilities", value: "multiple-abilities" },
        { label: "Multiple Races", value: "multiple-races" },
        { label: "Multiple Realms", value: "multiple-realms" },
        { label: "Music", value: "music" },
        { label: "Mutated Creatures", value: "mutated-creatures" },
        { label: "Mutations", value: "mutations" },
        { label: "Mysterious Family Background", value: "mysterious-family-background" },
        { label: "Mythical Beasts", value: "mythical-beasts" },
        { label: "Naive Protagonist", value: "naive-protagonist" },
        { label: "Nanotechnology", value: "nanotechnology" },
        { label: "Narcissistic Protagonist", value: "narcissistic-protagonist" },
        { label: "Non-human Characters", value: "non-human-characters" },
        { label: "Non-human Races", value: "non-human-races" },
        { label: "Non-humanoid Companions", value: "non-humanoid-companions" },
        { label: "Non-humanoid Protagonist", value: "non-humanoid-protagonist" },
        { label: "Norse Mythology", value: "norse-mythology" },
        { label: "Novel Possession", value: "novel-possession" },
        { label: "Obsessive Love", value: "obsessive-love" },
        { label: "Older Love Interests", value: "older-love-interests" },
        { label: "Orcs", value: "orcs" },
        { label: "Organized Crime", value: "organized-crime" },
        { label: "Outer Space", value: "outer-space" },
        { label: "Overprotective Family", value: "overprotective-family" },
        { label: "Parallel Worlds", value: "parallel-worlds" },
        { label: "Past Life Memories", value: "past-life-memories" },
        { label: "Past Memories", value: "past-memories" },
        { label: "Pill Concocting", value: "pill-concocting" },
        { label: "Pirates", value: "pirates" },
        { label: "Playful Protagonist", value: "playful-protagonist" },
        { label: "Poetry", value: "poetry" },
        { label: "Police", value: "police" },
        { label: "Polite Protagonist", value: "polite-protagonist" },
        { label: "Political Intrigue", value: "political-intrigue" },
        { label: "Polygamy", value: "polygamy" },
        { label: "Poor to Rich", value: "poor-to-rich" },
        { label: "Possession", value: "possession" },
        { label: "Possession story", value: "possession-story" },
        { label: "Possessive Characters", value: "possessive-characters" },
        { label: "Possessive Male Lead", value: "possessive-male-lead" },
        { label: "Post-apocalyptic", value: "post-apocalyptic" },
        { label: "Pragmatic Protagonist", value: "pragmatic-protagonist" },
        { label: "Pregnancy", value: "pregnancy" },
        { label: "Previous Life Talent", value: "previous-life-talent" },
        { label: "Priests", value: "priests" },
        { label: "Princes", value: "princes" },
        { label: "Profanity", value: "profanity" },
        { label: "Prophecies", value: "prophecies" },
        { label: "Protagonist Hides His Past", value: "protagonist-hides-his-past" },
        { label: "Protagonist Knows the Plot", value: "protagonist-knows-the-plot" },
        { label: "Protagonist Strong from Start", value: "protagonist-strong-from-start" },
        { label: "Protagonist Strong from the Start", value: "protagonist-strong-from-the-start" },
        { label: "Psychic Powers", value: "psychic-powers" },
        { label: "Psychopaths", value: "psychopaths" },
        { label: "Puppets", value: "puppets" },
        { label: "Quirky Characters", value: "quirky-characters" },
        { label: "Racism", value: "racism" },
        { label: "RefreshingGirl", value: "refreshinggirl" },
        { label: "Reincarnated as a Monster", value: "reincarnated-as-a-monster" },
        { label: "Reincarnated in Another World", value: "reincarnated-in-another-world" },
        { label: "Reincarnated into a Game World", value: "reincarnated-into-a-game-world" },
        { label: "Reincarnated into Another World", value: "reincarnated-into-another-world" },
        { label: "Relationships", value: "relationships" },
        { label: "Religions", value: "religions" },
        { label: "Restaurant", value: "restaurant" },
        { label: "Resurrection", value: "resurrection" },
        { label: "Return from Another World", value: "return-from-another-world" },
        { label: "Returning from Another World", value: "returning-from-another-world" },
        { label: "Rise to Power", value: "rise-to-power" },
        { label: "Rivalry", value: "rivalry" },
        { label: "Romance Fantasy", value: "romance-fantasy" },
        { label: "Royal Succession Struggle", value: "royal-succession-struggle" },
        { label: "Sailing", value: "sailing" },
        { label: "Salaryman", value: "salaryman" },
        { label: "Saving the World", value: "saving-the-world" },
        { label: "School Life", value: "school-life" },
        { label: "Sea Voyage", value: "sea-voyage" },
        { label: "Sealed Power", value: "sealed-power" },
        { label: "Secret Crush", value: "secret-crush" },
        { label: "Secret Techniques", value: "secret-techniques" },
        { label: "Secretive Protagonist", value: "secretive-protagonist" },
        { label: "Sects", value: "sects" },
        { label: "Seduction", value: "seduction" },
        { label: "Seeing Things Other Humans Can't", value: "seeing-things-other-humans-cant" },
        { label: "Selfish Protagonist", value: "selfish-protagonist" },
        { label: "Sentient Objects", value: "sentient-objects" },
        { label: "Seven Deadly Sins", value: "seven-deadly-sins" },
        { label: "Shameless Protagonist", value: "shameless-protagonist" },
        { label: "Shapeshifters", value: "shapeshifters" },
        { label: "Sharp-tongued Characters", value: "sharp-tongued-characters" },
        { label: "Shoujo-Ai Subplot", value: "shoujo-ai-subplot" },
        { label: "Showbiz", value: "showbiz" },
        { label: "Sibling Rivalry", value: "sibling-rivalry" },
        { label: "Sibling's Care", value: "siblings-care" },
        { label: "Siblings", value: "siblings" },
        { label: "Singers", value: "singers" },
        { label: "Skill Assimilation", value: "skill-assimilation" },
        { label: "Skill Books", value: "skill-books" },
        { label: "Skill Creation", value: "skill-creation" },
        { label: "Slow Growth at Start", value: "slow-growth-at-start" },
        { label: "Slow Romance", value: "slow-romance" },
        { label: "Slow-Burn Romance", value: "slow-burn-romance" },
        { label: "Social Outcasts", value: "social-outcasts" },
        { label: "Soul Power", value: "soul-power" },
        { label: "Spatial Manipulation", value: "spatial-manipulation" },
        { label: "Spies", value: "spies" },
        { label: "Spirit Users", value: "spirit-users" },
        { label: "Steampunk", value: "steampunk" },
        { label: "Stoic Characters", value: "stoic-characters" },
        { label: "Strength-based Social Hierarchy", value: "strength-based-social-hierarchy" },
        { label: "Strong Female Lead", value: "strong-female-lead" },
        { label: "Strong from the Start", value: "strong-from-the-start" },
        { label: "Strong to Stronger", value: "strong-to-stronger" },
        { label: "Student-Teacher Relationship", value: "student-teacher-relationship" },
        { label: "Summoned Hero", value: "summoned-hero" },
        { label: "Summoning Magic", value: "summoning-magic" },
        { label: "Survival", value: "survival" },
        { label: "Swordsman", value: "swordsman" },
        { label: "Swordsmanship", value: "swordsmanship" },
        { label: "Sworn Brothers", value: "sworn-brothers" },
        { label: "Talismans", value: "talismans" },
        { label: "Teachers", value: "teachers" },
        { label: "Teamwork", value: "teamwork" },
        { label: "Technological Gap", value: "technological-gap" },
        { label: "Terminal Illness", value: "terminal-illness" },
        { label: "Territory Management", value: "territory-management" },
        { label: "Thieves", value: "thieves" },
        { label: "Time Manipulation", value: "time-manipulation" },
        { label: "Tower Climbing", value: "tower-climbing" },
        { label: "Towers", value: "towers" },
        { label: "Transported into a Game World", value: "transported-into-a-game-world" },
        { label: "Transported into Another World", value: "transported-into-another-world" },
        { label: "Transported to Another World", value: "transported-to-another-world" },
        { label: "Traumatized Male Lead", value: "traumatized-male-lead" },
        { label: "Treasure Hunting", value: "treasure-hunting" },
        { label: "Tribal Society", value: "tribal-society" },
        { label: "Trolls", value: "trolls" },
        { label: "Twins", value: "twins" },
        { label: "Undead", value: "undead" },
        { label: "Undercover Protagonist", value: "undercover-protagonist" },
        { label: "Unique Cultivation Technique", value: "unique-cultivation-technique" },
        { label: "Unique Weapon", value: "unique-weapon" },
        { label: "University", value: "university" },
        { label: "Unreliable Narrator", value: "unreliable-narrator" },
        { label: "Unrequited Love · Secrets", value: "unrequited-love-%c2%b7-secrets" },
        { label: "Urban Fantasy", value: "urban-fantasy" },
        { label: "Vikings", value: "vikings" },
        { label: "Villain Protagonist", value: "villain-protagonist" },
        { label: "Virtual Reality", value: "virtual-reality" },
        { label: "Weak-to-Strong Worldbuilding", value: "weak-to-strong-worldbuilding" },
        { label: "Wealthy Characters", value: "wealthy-characters" },
        { label: "World Building", value: "world-building" },
        { label: "World Exploration", value: "world-exploration" },
        { label: "World Travel", value: "world-travel" },
        { label: "Yandere", value: "yandere" },
        { label: "Yuri", value: "yuri" },
        { label: "Zombies", value: "zombies" },
      ],
    },
  ],
}));

// "a,!b" (what the app sends for a list filter) -> { on: ["a"], off: ["b"] }
function picks(value) {
  var out = { on: [], off: [] };
  (value || "").split(",").forEach(function (v) {
    if (v) (v.charAt(0) === "!" ? out.off : out.on).push(v.replace(/^!/, ""));
  });
  return out;
}

var BASE_URL = "https://azurechronicles.com";
var API_URL = BASE_URL + "/wp-json/azurechronicles/v2";

function absoluteUrl(url) {
  if (!url) return url;
  if (url.indexOf("http") === 0) return url;
  if (url.indexOf("//") === 0) return "https:" + url;
  return BASE_URL + (url.charAt(0) === "/" ? "" : "/") + url;
}

function hasNextPage(html) {
  // `link[rel=next]` in <head> is unreliable (it ignores the query string, so it is present even
  // on an empty search); the pager's own "Next" link is only rendered when there is one.
  return !!selectAttr(html, ".ac-latest-pagination a.next", "href");
}

// /series/ with optional query params. Page 1 has no /page/1/ segment.
function seriesUrl(page, params) {
  var path = BASE_URL + "/series/" + (page > 1 ? "page/" + page + "/" : "");
  var qs = [];
  Object.keys(params).forEach(function (key) {
    if (params[key]) qs.push(key + "=" + encodeURIComponent(params[key]));
  });
  return path + (qs.length ? "?" + qs.join("&") : "");
}

// Each catalogue card is an <article class="ac-grid2-card">. Parse them one by one instead of
// building parallel arrays, so a card with a missing cover can't shift every later cover.
function parseSeries(html) {
  var chunks = html.split('<article class="ac-grid2-card">').slice(1);
  var seen = {};
  var novels = [];
  chunks.forEach(function (chunk) {
    var url = selectAttr(chunk, "a.ac-grid2-title-link", "href") || selectAttr(chunk, "a.ac-grid2-cover-link", "href");
    var title = selectText(chunk, ".ac-grid2-title") || selectAttr(chunk, "a.ac-grid2-cover-link", "title");
    if (!url || !title || seen[url]) return;
    seen[url] = true;
    novels.push({
      title: title,
      url: absoluteUrl(url),
      cover: absoluteUrl(selectAttr(chunk, "img.ac-grid2-cover-img", "src")) || null,
    });
  });
  return JSON.stringify({ novels: novels, hasNextPage: novels.length > 0 && hasNextPage(html) });
}

// Tags only work through the request the filter bar itself makes: /series/?tag[]=... is a 404. It
// needs the number (nonce) that the page carries.
function tagged(page, params, genres, tags) {
  var html = Http.get(BASE_URL + "/series/", "{}");
  var at = html.indexOf("ac_archive_filter_novels");
  var nonces = html.slice(0, Math.max(at, 0)).match(/const nonce\s*=\s*"[^"]+"/g) || [];
  if (!nonces.length) throw new Error("Azure Chronicles changed its filter page");
  var url = BASE_URL + "/wp-admin/admin-ajax.php?action=ac_archive_filter_novels&nonce=" + nonces.pop().match(/"([^"]+)"/)[1] + "&paged=" + page;
  Object.keys(params).forEach(function (k) { if (params[k]) url += "&" + k + "=" + encodeURIComponent(params[k]); });
  genres.forEach(function (g) { url += "&genre%5B%5D=" + encodeURIComponent(g); });
  tags.forEach(function (t) { url += "&tag%5B%5D=" + encodeURIComponent(t); });
  var data = (JSON.parse(Http.get(url, "{}")) || {}).data || {};
  var list = JSON.parse(parseSeries(data.html || ""));
  list.hasNextPage = list.novels.length > 0 && page < (data.max_pages || 1);
  return JSON.stringify(list);
}

// /latest/ cards are <div class="hc-card">; the cover is a CSS background-image, not an <img>.
function parseLatest(html) {
  var chunks = html.split('<div class="hc-card">').slice(1);
  var seen = {};
  var novels = [];
  chunks.forEach(function (chunk) {
    var url = selectAttr(chunk, "a.hc-card-cover", "href");
    var title = selectText(chunk, "h3.hc-card-title") || selectAttr(chunk, "a.hc-card-cover", "title");
    if (!url || !title || seen[url]) return;
    seen[url] = true;
    var style = selectAttr(chunk, "a.hc-card-cover", "style");
    var m = style.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
    novels.push({
      title: title,
      url: absoluteUrl(url),
      cover: m ? absoluteUrl(m[1]) : null,
    });
  });
  return JSON.stringify({ novels: novels, hasNextPage: novels.length > 0 && hasNextPage(html) });
}

function novelSlug(novelUrl) {
  var m = novelUrl.match(/\/novel\/([^\/?#]+)/);
  return m ? m[1] : "";
}

function novelDescription(html) {
  var paragraphs = selectAllText(html, "#synopsis-content p");
  var text = paragraphs.filter(function (p) { return p; }).join("\n\n").trim();
  // Fallback for a synopsis that isn't wrapped in <p> at all. The "Show more" toggle lives
  // outside #synopsis-content, so it can't leak in here.
  return text || selectText(html, "#synopsis-content");
}

// The "Details" card is a list of <span class="ac-md-key">Label</span><span class="ac-md-val">Value</span>
// rows (Type / Translator / Status / Origin / Release Year); read them as parallel arrays.
function detailValue(html, label) {
  var keys = selectAllText(html, ".ac-md-key");
  var vals = selectAllText(html, ".ac-md-val");
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === label.toLowerCase()) return vals[i] || "";
  }
  return "";
}

// Chapter list from the REST API: every chapter, oldest first, with real release dates and the
// free/paid flag. Returns null if the API doesn't answer with the expected JSON.
function chaptersFromApi(novelId, slug) {
  var out = [];
  var totalPages = 1;
  for (var page = 1; page <= totalPages && page <= 200; page++) {
    var body = Http.get(API_URL + "/novels/" + novelId + "/chapters?per_page=100&order=asc&page=" + page, "{}");
    var data;
    try {
      data = JSON.parse(body);
    } catch (e) {
      return null;
    }
    if (!data || !data.success || !data.data || !data.data.items) return null;
    totalPages = (data.data.meta && data.data.meta.total_pages) || 1;
    data.data.items.forEach(function (c) { out.push(c); });
  }
  if (!out.length) return null;

  var chapters = out
    .filter(function (c) { return c.is_released !== false; })
    .map(function (c) {
      var number = parseFloat(c.chapter_number);
      var date = c.public_at ? Date.parse(c.public_at) : NaN;
      return {
        name: c.title || ("Chapter " + c.chapter_number),
        url: BASE_URL + "/novel/" + slug + "/chapter-" + c.chapter_number + "/",
        chapterNumber: isNaN(number) ? undefined : number,
        dateUpload: isNaN(date) ? undefined : date,
        locked: !c.is_free && c.has_access === false,
      };
    });
  // order=asc already sorts by chapter number; this only guards against it being ignored.
  chapters.sort(function (a, b) {
    if (a.chapterNumber === undefined || b.chapterNumber === undefined) return 0;
    return a.chapterNumber - b.chapterNumber;
  });
  return chapters;
}

// Fallback: the 100 chapter rows rendered into the novel page (newest first there).
function chaptersFromPage(html) {
  var urls = selectAllAttr(html, "#chapters a.chapter-el", "href");
  var labels = selectAllAttr(html, "#chapters a.chapter-el", "data-ac-chapter-label");
  var locks = selectAllAttr(html, "#chapters a.chapter-el", "data-ac-locked");
  var chapters = urls.map(function (url, i) {
    var m = url.match(/chapter-([\d.]+)\/?$/);
    return {
      name: labels[i] || ("Chapter " + (m ? m[1] : i + 1)),
      url: absoluteUrl(url),
      chapterNumber: m ? parseFloat(m[1]) : undefined,
      locked: locks[i] === "1",
    };
  });
  chapters.sort(function (a, b) { return (a.chapterNumber || 0) - (b.chapterNumber || 0); });
  return chapters;
}

// The reader (NovelReaderViewModel.splitParagraphs + parseInlineHtml) turns `</p>` into a paragraph
// break and every `<br>` into a newline, but keeps all other text verbatim, and selectHtml() is
// Jsoup's *pretty-printed* outerHtml. For a chapter the site writes as ONE <p> with `<br>` between
// lines (some early chapters do), that comes out as "<p>Chapter 1\n  <br>\n  line two\n  <br>\n  ...":
// every line break becomes newline + newline-and-2-spaces + newline, i.e. a blank line between every
// line plus a 2-space indent, and the whole chapter is a single paragraph, so the reader can't drop
// the duplicated title line either.
//
// So rebuild the body here as clean one-<p>-per-paragraph HTML: whitespace and nbsp collapsed and
// trimmed, empty paragraphs dropped (the site never uses blank paragraphs as scene breaks; an
// empty `<li>&nbsp;</li>` spacer is the only one seen - real "***" breaks are text and stay), and
// only <b>/<strong>/<i>/<em>/<u>/<br> kept. Inline tags are re-balanced per paragraph.
function normalizeProse(html, title) {
  var inner = html.replace(/^\s*<div[^>]*>/i, "").replace(/<\/div>\s*$/i, "");
  var blocks = inner.split(/<\/?(?:p|div|ul|ol|li|h[1-6]|blockquote)(?:\s[^>]*)?>/i);
  var open = [];
  var out = [];

  function emit(part) {
    var startOpen = open.slice();
    var s = part.replace(/<(\/?)([a-z0-9]+)[^>]*>/gi, function (m, slash, rawName) {
      var name = rawName.toLowerCase();
      if (name === "br") return "<br>";
      if (!/^(?:b|strong|i|em|u)$/.test(name)) return "";
      if (!slash) {
        open.push(name);
        return "<" + name + ">";
      }
      var at = open.lastIndexOf(name);
      if (at < 0) return "";
      open.splice(at, 1);
      return "</" + name + ">";
    });
    s = s.replace(/&nbsp;|&#160;|&#xa0;|&#8203;|[\u00a0\u200b\u2060\ufeff]/gi, " ").replace(/\s+/g, " ");
    s = s.replace(/ ?<br> ?/g, "<br>").replace(/^(?: |<br>)+/, "").replace(/(?: |<br>)+$/, "");
    var hasText = s.replace(/<[^>]*>/g, "").replace(/\s+/g, "") !== "";
    if (!hasText) return;
    var opening = startOpen.map(function (t) { return "<" + t + ">"; }).join("");
    var closing = open.slice().reverse().map(function (t) { return "</" + t + ">"; }).join("");
    out.push(opening + s + closing);
  }

  blocks.forEach(function (block) {
    // A <p> with many <br>s is the site writing one line per paragraph. A couple of <br>s inside
    // a paragraph is a deliberate line break (e.g. a Q/A pair) and stays as <br>.
    var brs = (block.match(/<br\s*\/?>/gi) || []).length;
    (brs >= 3 ? block.split(/<br\s*\/?>/i) : [block]).forEach(emit);
  });

  // The page already prints the chapter name as its own heading and the reader prepends
  // Chapter.name, so a leading line that just repeats it would be shown twice.
  var key = function (v) { return v.replace(/<[^>]*>/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase(); };
  if (title && out.length && key(out[0]) === key(title)) out.shift();

  return out.map(function (p) { return "<p>" + p + "</p>"; }).join("\n");
}

globalThis.source = {

  // "Popular" = the full catalogue by views. (/popular-series/ is a fixed top-18 without paging.)
  popularNovels: function (page) {
    return parseSeries(Http.get(seriesUrl(page, { sort: "views" }), "{}"));
  },

  latestNovels: function (page) {
    var url = BASE_URL + "/latest/" + (page > 1 ? "page/" + page + "/" : "");
    return parseLatest(Http.get(url, "{}"));
  },

  // The app routes the filter sheet through searchNovels too, so filter-only browsing (empty
  // query) works: /series/ takes q and every filter together.
  searchNovels: function (query, page, filtersJson) {
    var filters = JSON.parse(filtersJson || "{}");
    var params = { q: (query || "").trim(), type: filters.type, status: filters.status, sort: filters.sort };
    var genres = picks(filters.genre).on;
    var tags = picks(filters.tag).on;
    if (tags.length) return tagged(page, params, genres, tags);
    // seriesUrl() encodes values only, so the pre-encoded `genre%5B%5D` keys pass through intact.
    var url = seriesUrl(page, params);
    genres.forEach(function (g) { url += (url.indexOf("?") < 0 ? "?" : "&") + "genre%5B%5D=" + encodeURIComponent(g); });
    return parseSeries(Http.get(url, "{}"));
  },

  novelDetails: function (url) {
    var html = Http.get(url, "{}");
    var cover = selectAttr(html, "#ac-cover-img img", "src") || selectAttr(html, 'meta[property="og:image"]', "content");
    return JSON.stringify({
      title: selectText(html, "#ac-novel-title"),
      cover: cover ? absoluteUrl(cover) : null,
      description: novelDescription(html),
      genres: selectAllText(html, "#ac-genres-row a span"),
      status: detailValue(html, "Status"),
    });
  },

  chapterList: function (novelUrl) {
    var slug = novelSlug(novelUrl);
    var html = Http.get(novelUrl, "{}");
    var idMatch = (selectAttr(html, "body", "class") || "").match(/postid-(\d+)/);
    if (idMatch) {
      var fromApi = chaptersFromApi(idMatch[1], slug);
      if (fromApi) return JSON.stringify(fromApi);
    }
    return JSON.stringify(chaptersFromPage(html));
  },

  // Free chapters: the prose block. Locked chapters have no `#ac-chapter-prose` at all (just the
  // coin gate), so this is "" for them, on purpose.
  chapterContent: function (chapterUrl) {
    var html = Http.get(chapterUrl, "{}");
    var prose = selectHtml(html, "#ac-chapter-prose");
    return prose ? normalizeProse(prose, selectText(html, "h1.ac-r-chapter-name")) : "";
  },

};
