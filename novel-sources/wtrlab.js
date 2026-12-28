// Portions copyright (c) 2021 Rajarshee Chatterjee (LNReader plugins), MIT License; see NOTICE.
//
// WTR-LAB (wtr-lab.com): Chinese web novels machine-translated into English, mostly by Gemini
// ("AI" translations). Ported from LNReader's WTR-LAB plugin
// (github.com/lnreader/lnreader-plugins, plugins/english/wtrlab.ts, MIT licence) to Kizuna's
// NovelSource contract (docs/novel-sources/README.md), then cut down. See NOTICE.
//
// What this port keeps and drops, checked live on 2026-11-25:
// - Chapters are read in **AI mode only**. `POST /api/reader/get {translate:"ai"}` returns a
//   `content_url` whose JSON holds `body` as a plain array of English paragraphs plus
//   `glossary_data.terms` ([english, chinese] pairs). Names in the body are tokens like
//   `※9⛬` that index into those terms. No login, no encryption.
// - The Web/Web+ modes are left out on purpose. Their body arrives AES-encrypted Chinese that
//   the LNReader plugin decrypts with a key scraped from the site's JS and then runs through
//   Google's internal translate endpoint with a scraped API key. Working around the site's
//   encryption and borrowing Google's key aren't things this plugin should do, and AI mode
//   reads better anyway.
// - A chapter with no AI translation yet (newest chapters are "locked" until the community
//   unlocks them) shows a short notice instead of text.
// - Titles can hold reveal tokens `%{Safe Name|base64}`; the base64 is the real name (e.g.
//   "Ninja World" hides "Naruto"). Like the original, the real name wins.

var SITE = "https://wtr-lab.com";
var LANG_PATH = "/en/";
var FINDER_PAGE_SIZE = 10;

var GENRES = [
  "Action", "Adult", "Adventure", "Comedy", "Drama", "Ecchi", "Erciyuan", "Fan-Fiction", "Fantasy",
  "Game", "Gender-Bender", "Harem", "Historical", "Horror", "Josei", "Martial-Arts", "Mature",
  "Mecha", "Military", "Mystery", "Psychological", "Romance", "School-Life", "Sci-Fi", "Seinen",
  "Shoujo", "Shoujo-Ai", "Shounen", "Shounen-Ai", "Slice-Of-Life", "Smut", "Sports",
  "Supernatural", "Tragedy", "Urban-Life", "Wuxia", "Xianxia", "Xuanhuan", "Yaoi", "Yuri",
];

// The novel finder's tags, by the site's groups ("id=name|..."), read from its page on 2026-12-28.
var TAGS = [];
[
  ["Protagonist Archetypes", "417=Male Protagonist|275=Female Protagonist|717=Transmigration|578=Reincarnation|134=Clever Protagonist|555=Proactive Protagonist|750=Weak to Strong|197=Determined Protagonist|731=Underestimated Protagonist|111=Calm Protagonist|547=Pragmatic Protagonist|506=Overpowered Protagonist|342=Hiding True Abilities|81=Beautiful Female Lead|721=Transported to Another World|447=Modern Knowledge|327=Handsome Male Lead|611=Secretive Protagonist|306=Genius Protagonist|687=Sudden Strength Gain|715=Tragic Past|171=Cunning Protagonist|595=Ruthless Protagonist|432=Mature Protagonist|328=Hard-Working Protagonist|560=Protagonist Strong from the Start|829=Reborn|268=Fast Learner|539=Poor Protagonist|150=Confident Protagonist|118=Character Growth|43=Antihero Protagonist|115=Caring Protagonist|343=Hiding True Identity|500=Orphans|125=Child Protagonist|630=Shameless Protagonist|577=Reincarnated in Another World|407=Low-key Protagonist|120=Charming Protagonist|116=Cautious Protagonist|606=Second Chance|409=Lucky Protagonist|682=Strong to Stronger|56=Arrogant Characters|248=Evolution|551=Previous Life Talent|422=Manipulative Characters|261=Famous Protagonist|114=Carefree Protagonist|831=Reborn as the Villain|486=Non-humanoid Protagonist|142=Cold Protagonist|418=Male to Female|616=Selfish Protagonist|387=Lazy Protagonist|246=Evil Protagonist|87=Black Belly|147=Coming of Age|898=Quick Transmigration|803=Heaven Defying Comprehension|531=Playful Protagonist|175=Cute Protagonist|719=Transported into a Game World|397=Loner Protagonist|516=Past Trauma|312=God Protagonist|119=Charismatic Protagonist|658=Slow Growth at Start|213=Doting Parents|519=Perverted Protagonist|458=Multiple Protagonists|718=Transplanted Memories|6=Accelerated Growth|395=Loli|590=Righteous Protagonist|749=Weak Protagonist|468=Mysterious Family Background|633=Sharp-tongued Characters|474=Naive Protagonist|574=Reincarnated as a Monster|272=Fearless Protagonist|871=Behind-the-Scenes Mastermind|20=Adopted Protagonist|849=Immortal Protagonist|444=Mob Protagonist|477=Near-Death Experience|337=Helpful Protagonist|165=Cross-dressing|352=Humanoid Protagonist|618=Seme Protagonist|24=Age Progression|46=Apathetic Protagonist|566=Quirky Characters|254=Fallen Nobility|212=Doting Older Siblings|580=Reluctant Protagonist|331=Hated Protagonist|330=Harsh Training|200=Disabilities|348=Hot-blooded Protagonist|518=Personality Changes|3=Absent Parents|1=Abandoned Children|192=Dense Protagonist|49=Appearance Different from Actual Age|383=Lack of Common Sense|598=Salaryman|392=Limited Lifespan|584=Returning from Another World|158=Couple Growth|727=Twisted Personality|605=Sealed Power|842=Simultaneous Transmigration|25=Age Regression|530=Playboys|736=Unlucky Protagonist|260=Famous Parents|653=Skill Creation|26=Aggressive Characters|535=Polite Protagonist|651=Skill Assimilation|724=Trickster|563=Psychopaths|36=Androgynous Characters|369=Introverted Protagonist|641=Shy Characters|65=Average-looking Protagonist|456=Multiple Personalities|810=Undead Protagonist|741=Villainess Noble Girls|231=Elderly Protagonist|131=Chuunibyou|674=Stoic Characters|240=Enlightenment|350=Human Weapon|203=Dishonest Protagonist|19=Adopted Children|186=Delinquents|161=Cowardly Protagonist|565=Quiet Characters|325=Half-human Protagonist|617=Selfless Protagonist|711=Timid Protagonist|655=Slave Protagonist|475=Narcissistic Protagonist|172=Curious Protagonist|596=Sadistic Characters|683=Stubborn Protagonist|690=Summoned Hero|575=Reincarnated as an Object|346=Honest Protagonist|269=Fat Protagonist|270=Fat to Fit|234=Emotionally Weak Protagonist|310=Glasses-wearing Protagonist|569=Race Change|382=Kuudere|91=Blind Protagonist|621=Sentimental Protagonist|130=Childish Protagonist|503=Outcasts|204=Distrustful Protagonist|276=Female to Male|182=Dead Protagonist|67=Awkward Protagonist|42=Anti-social Protagonist|712=Tomboyish Female Lead|722=Trap|427=Masochistic Characters|467=Mute Character|637=Shota|363=Inferiority Complex|677=Straight Uke|99=Bookworm|145=Coma|737=Unreliable Narrator|288=Former Hero|302=Genderless Protagonist|728=Ugly Protagonist|63=Autism|479=Neet|86=Bisexual Protagonist|361=Indecisive Protagonist|508=Pacifist Protagonist|676=Straight Seme|344=Hikikomori|287=Forgetful Protagonist|375=Jobless Class|602=Schizophrenia|292=Fujoshi"],
  ["Adaptations", "772=Soul Land|769=Ninja World|767=Pirates|818=Collapse World: Impact 3|766=Comic Universe|815=Element World|771=Pocket Monsters|889=Star Train World|768=Magic Academy|804=Detective World|776=Sorcerer World|844=Nasuverse|775=War Tabletop World|812=Demon Hunting World|820=Siheyuan|832=Heavenly Flame World|773=Dragon World|770=Soul Reaper World|833=Operator World|843=Kamen Rider|838=Giant Hero World|778=Comic Universe|791=Champion Arena World|785=Cosmic Star World|861=Qing Transmigration|900=Veiled Sky World|799=Mystic Path Saga|794=Tabletop RPG World|837=Punch Hero World|836=Vigilante Squad|813=Ice and Fire Saga|790=Block World|858=Project Moon|867=Zenless Zone Zero|814=Guild World|845=Versatile Mage|777=Hunter World|774=Card Duel World!|894=God Academy World|834=Race Girl World|870=Slay the Gods|856=Resident Evil|783=Neon Future World|854=Classroom of the Elite|887=Dragon Raja|840=Dungeon Adventure World|851=Digital Monster World|826=Undead King World|859=JoJo’s Bizarre Adventure|865=Hikigaya|850=Toaru|857=Touhou Project|847=Highschool DxD|893=Mortal Cultivation World|903=Echo Resonance World|896=Shipgirl World|852=The Walking Dead|904=Crimson Chamber World|886=Food Wars!|885=Blue Archive|819=Monster Slayer Saga|816=Journey Mage World|888=Monster Hunter|864=King's Avatar|892=Reincarnation Saga World|866=Strike the Blood|902=Blessed World|862=Kirkmanverse|853=Lord of the Ring|817=Galaxy Wars|872=Final Fantasy|839=Magic Knight World|869=The Eminence in Shadow|868=Fabulous Beast|895=Demon Spirit World|863=Pirates of Caribbean|901=Spider Reincarnation World|801=Honghuang|800=Immortal Pantheon World|74=Based on an Anime|72=Based on a Video Game|71=Based on a TV Show|69=Based on a Movie|8=Adapted from Manga|796=Journey to the West|11=Adapted to Drama|15=Adapted to Manhua|10=Adapted to Anime|12=Adapted to Drama CD|73=Based on a Visual Novel|14=Adapted to Manga|13=Adapted to Game|17=Adapted to Movie|846=Adapted to Donghua|9=Adapted from Manhua|16=Adapted to Manhwa|66=Award-winning Work|743=Vocaloid|18=Adapted to Visual Novel|70=Based on a Song"],
  ["Power Systems", "696=System|297=Game Elements|169=Cultivation|27=Alchemy|755=Wizards|827=Class Awakening|122=Cheats|667=Special Abilities|410=Magic|390=Level System|315=Godly Powers|414=Magical Space|267=Fast Cultivation|830=Reality-Game Fusion|93=Bloodlines|732=Unique Cultivation Technique|341=Hidden Abilities|426=Martial Spirits|95=Body Tempering|797=Devouring|735=Unlimited Flow|251=Eye Powers|693=Survival Game|694=Sword And Magic|781=Gao Wu|811=Sign In|716=Transformation Ability|278=Firearms|793=Proficiency|691=Summoning Magic|48=Appearance Changes|742=Virtual Reality|59=Artificial Intelligence|179=Dao Comprehension|786=Simulator|2=Ability Steal|665=Spatial Manipulation|663=Soul Power|232=Elemental Magic|304=Genetic Modifications|527=Pill Concocting|707=Time Manipulation|415=Magical Technology|583=Resurrection|561=Protagonist with Multiple Bodies|792=Mortal Flow|332=Healers|136=Clones|548=Precognition|401=Lottery|298=Game Ranking System|615=Seeing Things Other Humans Can't|562=Psychic Powers|205=Divination|443=MMORPG|784=Game Creator|629=Sexual Cultivation Technique|807=Copy|190=Demonic Cultivation Technique|412=Magic Formations|478=Necromancer|413=Magical Girls|335=Heavenly Tribulation|632=Sharing A Body|542=Possession|230=Eidetic Memory|173=Curses|891=Appraisal Cheat|250=Exorcism|37=Androids|753=Wishes|576=Reincarnated in a Game World|149=Conditional Power|320=Grinding|439=Mind Control|808=Faith Dependent Deities|526=Pill Based Cultivation|822=Array|94=Body Swap|631=Shapeshifters|206=Divine Protection|890=System Misunderstanding|178=Dao Companion|305=Genies|670=Spirit Users|220=Dungeon Master|92=Blood Manipulation|354=Hypnotism|652=Skill Books|365=Inscriptions|85=Biochip|371=Invisibility|101=Brainwashing|511=Parasites|41=Anti-Magic|496=Onmyouji|502=Otome Game|295=Galge|64=Automatons|168=Cryostasis|855=Stand User"],
  ["Socio-Political Structures", "108=Business Management|388=Leadership|379=Kingdom Building|266=Farming|751=Wealthy Characters|540=Poor to Rich|680=Strength-based Social Hierarchy|485=Nobles|536=Politics|5=Academy|594=Royalty|748=Wars|51=Aristocracy|688=Sudden Wealth|437=Military|420=Management|802=Territory Management|54=Army Building|428=Master-Disciple Relationship|448=Money Grubber|408=Loyal Subordinates|235=Empires|162=Crafting|823=Lord|75=Battle Academy|380=Kingdoms|53=Army|362=Industrialization|609=Secret Organizations|132=Clan Building|678=Strategic Battles|698=Teamwork|76=Battle Competition|153=Contracts|358=Imperial Harem|613=Sect Development|529=Pirates|61=Assassins|156=Cosmic Wars|228=Economics|429=Master-Servant Relationship|159=Court Official|381=Knights|185=Debts|300=Gangs|303=Generals|226=Earth Invasion|353=Hunters|100=Boss-Subordinate Relationship|806=Business Wars|656=Slaves|258=Family Business|579=Religions|431=Matriarchy|685=Student-Teacher Relationship|322=Guilds|247=Evil Religions|589=Rich to Poor|282=Fleet Battles|296=Gambling|242=Eunuch|218=Drugs|137=Clubs|52=Arms Dealers|684=Student Council|747=War Records|599=Samurai|29=All-Girls School|702=Terrorists|308=Gladiators|376=JSDF"],
  ["Worldbuilding", "446=Modern Day|265=Fantasy World|756=World Hopping|30=Alternate World|459=Multiple Realms|47=Apocalypse|710=Time Travel|34=Ancient China|294=Futuristic Setting|757=World Travel|35=Ancient Times|544=Post-apocalyptic|505=Outer Space|510=Parallel Worlds|368=Interdimensional Travel|699=Technological Gap|221=Dungeons|243=European Ambience|828=Spiritual Energy Revival|462=Multiple Transported Individuals|434=Medieval|301=Gate to Another World|880=1970s|223=Dystopia|706=Time Loop|460=Multiple Reincarnated Individuals|493=Omegaverse|795=Three Kingdoms|881=1980s|461=Multiple Timelines|883=2000s|347=Hospital|554=Prison|882=1990s|884=2010s|454=Mpreg|879=1960s|723=Tribal Society|582=Restaurant|835=Steampunk|336=Hell|334=Heaven|400=Lost Civilizations|758=World Tree|878=1950s|708=Time Paradox|720=Transported Modern Structure|877=1940s|391=Library|450=Monster Society|876=1930s|874=1910s|875=1920s|133=Classic|32=Amusement Park|873=1900s"],
  ["Narrative", "899=Face Slapping|692=Survival|601=Schemes And Conspiracies|515=Past Plays a Big Role|612=Secrets|585=Revenge|166=Crossover|546=Power Struggle|83=Betrayal|608=Secret Identity|600=Saving the World|471=Mystery Solving|364=Inheritance|455=Multiple Identities|163=Crime|183=Death|318=Gore|591=Rivalry|470=Mysterious Past|457=Multiple POV|513=Parody|370=Investigations|121=Chat Rooms|709=Time Skip|463=Murders|498=Organized Crime|31=Amnesia|164=Criminals|824=Life Script|349=Human Experimentation|573=Rebellion|705=Thriller|241=Episodic|557=Prophecies|281=Flashbacks|798=Eavesdropping|355=Identity Crisis|112=Cannibalism|483=Nightmares|152=Conflicting Loyalties|143=Collection of Short Stories|897=Cheat Handover|367=Interconnected Storylines|187=Delusions|636=Short Story|487=Non-linear Storytelling|356=Imaginary Friend|494=Oneshot"],
  ["Beings & Factions", "452=Monsters|316=Gods|80=Beasts|191=Demons|695=Sword Wielder|357=Immortals|78=Beast Companions|216=Dragons|679=Strategist|307=Ghosts|765=Zombies|264=Fantasy Creatures|465=Mutated Creatures|411=Magic Beasts|28=Aliens|451=Monster Tamer|484=Ninjas|534=Police|244=Evil Gods|245=Evil Organizations|339=Heroes|664=Souls|22=Adventurers|472=Mythical Beasts|671=Spirits|188=Demi-Humans|233=Elves|466=Mutations|740=Vampires|754=Witches|38=Angels|79=Beastkin|189=Demon Lord|314=Goddesses|289=Fox Spirits|239=Engineer|669=Spirit Advisor|366=Insects|389=Legends|686=Succubus|449=Monster Girls|222=Dwarfs|620=Sentient Objects|311=Goblins|338=Herbalist|497=Orcs|597=Saints|524=Phoenixes|313=God-human Relationship|553=Priests|256=Familiars|761=Youkai|752=Werebeasts|700=Tentacles|252=Fairies|624=Seven Deadly Sins|374=Jiangshi|219=Druids|552=Priestesses|253=Fallen Angels|360=Incubus|635=Shikigami|739=Valkyries|319=Grave Keepers|317=Golems|62=Astrologers|345=Homunculus|625=Seven Virtues"],
  ["Relationship Tropes", "329=Harem-seeking Protagonist|257=Family|259=Family Conflict|255=Familial Love|787=Single Female Lead|592=Romantic Subplot|198=Devoted Love Interests|644=Siblings|211=Doting Love Interests|681=Strong Love Interests|225=Early Romance|424=Marriage|141=Cold Love Interests|184=Death of Loved Ones|543=Possessive Characters|127=Childhood Friends|403=Love Interest Falls in Love First|55=Arranged Marriage|199=Different Social Status|760=Yandere|148=Complex Family Relationships|659=Slow Romance|490=Obsessive Love|549=Pregnancy|538=Polygamy|492=Older Love Interests|545=Power Couple|586=Reverse Harem|541=Popular Love Interests|237=Enemies Become Lovers|103=Broken Engagement|825=More Children More Blessings|135=Clingy Lover|351=Human-Nonhuman Relationship|725=Tsundere|764=Younger Sisters|207=Divorce|404=Love Rivals|402=Love at First Sight|419=Male Yandere|280=First-time Intercourse|425=Marriage of Convenience|105=Brotherhood|284=Forced into a Relationship|279=First Love|373=Jealousy|726=Twins|151=Confinement|660=Smart Couple|517=Persistent Love Interests|128=Childhood Love|84=Bickering Couple|614=Seduction|405=Love Triangles|638=Shoujo-Ai Subplot|238=Engagement|738=Unrequited Love|571=Rape|607=Secret Crush|271=Fated Lovers|385=Late Romance|763=Younger Love Interests|286=Forced Marriage|649=Single Parent|645=Siblings Not Related by Blood|643=Sibling's Care|377=Kidnappings|406=Lovers Reunited|378=Kind Love Interests|568=R-18|610=Secret Relationship|559=Protagonist Falls in Love First|642=Sibling Rivalry|730=Unconditional Love|762=Younger Brothers|639=Shounen-Ai Subplot|21=Adultery|495=Online Romance|124=Child Abuse|537=Polyandry|398=Long Separations|482=Netori|507=Overprotective Siblings|713=Torture|88=Blackmail|491=Office Romance|236=Enemies Become Allies|650=Sister Complex|572=Rape Victim Becomes Lover|285=Forced Living Arrangements|23=Affair|321=Guardian Relationship|90=Blind Dates|550=Pretend Lovers|704=Threesome|848=Furry Relationship|359=Incest|104=Brother Complex|587=Reverse Rape|160=Cousins|627=Sex Slaves|628=Sexual Abuse|672=Stalkers|619=Senpai-Kouhai Relationship|423=Manly Gay Couple|129=Childhood Promise|290=Friends Become Enemies|480=Netorare|654=Slave Harem|441=Mismatched Couple|273=Fellatio|309=Glasses-wearing Love Interests|138=Clumsy Love Interests|558=Prostitutes|488=Nudity|626=Sex Friends|438=Mind Break|499=Orgy|77=BDSM|673=Stockholm Syndrome|293=Futanari|430=Masturbation|326=Handjob|33=Anal|399=Long-distance Relationship|588=Reversible Couple|745=Voyeurism|512=Parent Complex|170=Cunnilingus|82=Bestiality|102=Breast Fetish|249=Exhibitionism|481=Netorase|504=Outdoor Intercourse|714=Toys|509=Paizuri"],
  ["Professional Archetypes", "640=Showbiz|117=Celebrities|109=Businessmen|780=Football|809=Basketball|782=Live Streaming|7=Acting|433=Medical Knowledge|299=Gamers|208=Doctors|662=Soldiers|675=Store Owner|603=Scientists|759=Writers|464=Music|196=Detectives|648=Singers|697=Teachers|453=Movies|623=Servants|533=Poisons|416=Maids|435=Mercenaries|436=Merchants|123=Chefs|224=e-Sports|668=Spies|68=Bands|666=Spear Wielder|274=Female Master|323=Gunfighters|60=Artists|50=Archery|556=Programmer|514=Part-Time Job|733=Unique Weapon User|97=Bodyguards|324=Hackers|779=Hollywood|89=Blacksmith|157=Cosplay|703=Thieves|386=Lawyers|528=Pilots|622=Serial Killers|521=Pharmacist|421=Mangaka|532=Poetry|215=Dragon Slayers|860=Machinist |110=Butlers|44=Antique Shop|564=Puppeteers|214=Dragon Riders|177=Dancers|445=Models|525=Photography|634=Shield User|581=Reporters|489=Nurses|744=Voice Actors|746=Waiters|604=Sculptors|229=Editors"],
  ["Tone & Atmosphere", "146=Comedic Undertone|181=Dark|193=Depictions of Cruelty|442=Misunderstandings|333=Heartwarming|476=Nationalism|291=Friendship|167=Cruel Characters|789=Dark Fantasy|4=Abusive Characters|107=Bullying|195=Destiny|646=Sickly Characters|570=Racism|176=Cute Story|201=Discrimination|689=Suicides|396=Loneliness|701=Terminal Illness|155=Corruption|661=Social Outcasts|194=Depression|522=Philosophical|262=Fanaticism|567=R-15|469=Mysterious Illness|523=Phobias"],
  ["Miscellaneous Narrative Elements", "58=Artifacts|144=College/University|473=Mythology|520=Pets|227=Easy Going Life|788=Western Names|126=Childcare|154=Cooking|174=Cute Children|180=Daoism|140=Cohabitation|394=Living Alone|501=Otaku|39=Animal Characteristics|217=Dreams|57=Artifact Crafting|113=Card Games|734=Unique Weapons|210=Domestic Affairs|393=Living Abroad|98=Books|40=Animal Rearing|593=Roommates|45=Apartment Life|841=Daily Intelligence|139=Co-Workers|283=Folklore|372=Jack of All Trades|106=Buddhism|209=Dolls/Puppets|277=Feng Shui|821=Hong Kong|729=Ugly to Beautiful|340=Heterochromia|384=Language Barrier|202=Disfigurement|657=Sleeping|96=Body-double|647=Sign Language|440=Misandry"],
].forEach(function (group) {
  group[1].split("|").forEach(function (t) {
    var at = t.indexOf("=");
    TAGS.push({ label: t.slice(at + 1), value: t.slice(0, at), group: group[0] });
  });
});

Register(JSON.stringify({
  id: "wtrlab",
  name: "WTR-LAB",
  lang: "en",
  baseUrl: SITE,
  version: "1.1.0",
  supportsLatest: true,
  iconUrl: "https://www.google.com/s2/favicons?sz=64&domain=wtr-lab.com",
  filters: [
    {
      id: "orderBy",
      name: "Sort by",
      options: [
        { label: "Weekly views", value: "weekly_rank" },
        { label: "Daily views", value: "daily_rank" },
        { label: "Monthly views", value: "monthly_rank" },
        { label: "All-time views", value: "view" },
        { label: "Rating", value: "rating" },
        { label: "Weighted rating", value: "weighted" },
        { label: "Review count", value: "total_rate" },
        { label: "Vote count", value: "vote" },
        { label: "Readers", value: "reader" },
        { label: "Chapters", value: "chapter" },
        { label: "Characters", value: "character" },
        { label: "Recently updated", value: "update" },
        { label: "Recently added", value: "date" },
        { label: "Name", value: "name" },
        { label: "Daily gems", value: "gem_daily" },
        { label: "Weekly gems", value: "gem_weekly" },
        { label: "Monthly gems", value: "gem_monthly" },
        { label: "All-time gems", value: "gem" },
      ],
    },
    {
      id: "order",
      name: "Order",
      options: [
        { label: "Descending", value: "desc" },
        { label: "Ascending", value: "asc" },
      ],
    },
    {
      id: "minr",
      name: "Rating",
      options: [
        { label: "2.0 and up", value: "2.0" },
        { label: "3.0 and up", value: "3.0" },
        { label: "3.5 and up", value: "3.5" },
        { label: "4.0 and up", value: "4.0" },
        { label: "4.5 and up", value: "4.5" },
      ],
    },
    {
      id: "minrc",
      name: "Reviews, at least",
      options: [
        { label: "5", value: "5" },
        { label: "10", value: "10" },
        { label: "20", value: "20" },
        { label: "30", value: "30" },
        { label: "50", value: "50" },
      ],
    },
    {
      id: "chapters",
      name: "Chapters, at least",
      options: [
        { label: "100", value: "100" },
        { label: "200", value: "200" },
        { label: "500", value: "500" },
        { label: "1000", value: "1000" },
        { label: "2000", value: "2000" },
        { label: "5000", value: "5000" },
      ],
    },
    {
      id: "addition_age",
      name: "Added",
      options: [
        { label: "Last 2 days", value: "day" },
        { label: "Last week", value: "week" },
        { label: "Last month", value: "month" },
        { label: "Last 3 months", value: "3month" },
        { label: "Last 6 months", value: "6month" },
        { label: "Last year", value: "year" },
      ],
    },
    {
      id: "release_status",
      name: "Release",
      options: [
        { label: "Released", value: "released" },
        { label: "On voting", value: "voting" },
      ],
    },
    {
      id: "status",
      name: "Status",
      type: "multi",
      options: [
        { label: "Ongoing", value: "ongoing" },
        { label: "Completed", value: "completed" },
        { label: "Hiatus", value: "hiatus" },
        { label: "Dropped", value: "dropped" },
      ],
    },
    {
      id: "gc",
      name: "Match genres",
      options: [
        { label: "All of them", value: "and" },
        { label: "Any of them", value: "or" },
      ],
    },
    {
      id: "tc",
      name: "Match tags",
      options: [
        { label: "All of them", value: "and" },
        { label: "Any of them", value: "or" },
      ],
    },
    {
      id: "genre",
      name: "Genres",
      type: "tri",
      options: GENRES.map(function (g, i) { return { label: g.replace(/-/g, " "), value: String(i + 1) }; }),
    },
    {
      id: "tags",
      name: "Tags",
      type: "tri",
      options: TAGS,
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

// ---- base64 -> UTF-8 (QuickJS has no atob/TextDecoder) ----
var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64ToUtf8(input) {
  var s = String(input).replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) return "";
  var bytes = [];
  var buffer = 0;
  var bits = 0;
  for (var i = 0; i < s.length; i++) {
    buffer = (buffer << 6) | B64.indexOf(s.charAt(i));
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  var out = "";
  for (var j = 0; j < bytes.length;) {
    var b = bytes[j++];
    var cp;
    if (b < 0x80) cp = b;
    else if (b >= 0xf0) cp = ((b & 0x07) << 18) | ((bytes[j++] & 0x3f) << 12) | ((bytes[j++] & 0x3f) << 6) | (bytes[j++] & 0x3f);
    else if (b >= 0xe0) cp = ((b & 0x0f) << 12) | ((bytes[j++] & 0x3f) << 6) | (bytes[j++] & 0x3f);
    else cp = ((b & 0x1f) << 6) | (bytes[j++] & 0x3f);
    out += String.fromCodePoint(cp);
  }
  return out;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// %{"Safe": "b64"} or %{Safe|b64} -> the decoded real text, else the safe text.
function resolveTokens(str) {
  if (!str) return "";
  return String(str).replace(
    /%\{(?:"([^"]*)":\s*"?([A-Za-z0-9+/=_-]+)"?|([^|{}%]+?)\s*\|\s*([A-Za-z0-9+/=_-]+))\}/g,
    function (match, safe1, b64a, safe2, b64b) {
      var safe = (safe1 || safe2 || "").trim();
      var decoded = base64ToUtf8((b64a || b64b || "").trim());
      return decoded || safe || match;
    },
  );
}

function novelUrl(rawId, slug) {
  return SITE + LANG_PATH + "serie-" + rawId + "/" + slug;
}

function nextData(html) {
  var m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}

function toNovel(serie) {
  var data = serie.data || {};
  return {
    title: resolveTokens(data.title || serie.slug || ""),
    url: novelUrl(serie.raw_id, serie.slug),
    cover: data.image || null,
  };
}

function finder(params, page) {
  var finderHtml = Http.get(SITE + "/en/novel-finder", "{}");
  var nd = nextData(finderHtml);
  if (!nd) throw new Error("WTR-LAB: novel finder page changed (no __NEXT_DATA__)");
  var url = SITE + "/_next/data/" + nd.buildId + "/en/novel-finder.json?page=" + page + params;
  var props = JSON.parse(Http.get(url, "{}")).pageProps || {};
  var seen = {};
  var novels = (props.series || []).filter(function (s) {
    if (seen[s.raw_id]) return false;
    seen[s.raw_id] = true;
    return true;
  }).map(toNovel);
  var total = props.count || 0;
  return JSON.stringify({
    novels: novels,
    hasNextPage: novels.length > 0 && (total ? page * FINDER_PAGE_SIZE < total : novels.length >= FINDER_PAGE_SIZE),
  });
}

function parseNovelPath(url) {
  var m = String(url).match(/serie-(\d+)\/([^/?#]+)/);
  return m ? { rawId: m[1], slug: m[2] } : null;
}

globalThis.source = {

  popularNovels: function (page) {
    return finder("&orderBy=weekly_rank&status=all", page);
  },

  latestNovels: function (page) {
    var res = JSON.parse(Http.post(
      SITE + "/api/home/recent",
      JSON.stringify({ page: page }),
      JSON.stringify({ "Content-Type": "application/json" }),
    ));
    var novels = (res.data || []).map(function (d) { return toNovel(d.serie); });
    return JSON.stringify({ novels: novels, hasNextPage: novels.length > 0 });
  },

  searchNovels: function (query, page, filtersJson) {
    var filters = JSON.parse(filtersJson || "{}");
    var genres = picks(filters.genre);
    var tags = picks(filters.tags);
    var by = filters.orderBy || (query ? "view" : "weekly_rank");
    // The finder's own names: gi / ge = genres in / not in, ti / te the same for tags, gc / tc = "and"
    // or "or" between the ones in.
    var fields = {
      orderBy: by,
      order: filters.order || "desc",
      status: filters.status || "all",
      // As the site does it: gem lists are of released novels only.
      release_status: filters.release_status || (by.indexOf("gem") === 0 ? "released" : "all"),
      addition_age: filters.addition_age || "all",
      text: query,
      gi: genres.on.join(","),
      ge: genres.off.join(","),
      gc: filters.gc || "and",
      ti: tags.on.join(","),
      te: tags.off.join(","),
      tc: filters.tc || "and",
      count_type: filters.chapters ? "chapter" : "",
      count_filter: filters.chapters ? "min" : "",
      count_value: filters.chapters,
      minr: filters.minr,
      // The weighted rating needs a least number of reviews; 5 is the site's own.
      minrc: filters.minrc || (by === "weighted" ? "5" : ""),
    };
    var params = "";
    Object.keys(fields).forEach(function (k) {
      if (fields[k]) params += "&" + k + "=" + encodeURIComponent(fields[k]);
    });
    return finder(params, page);
  },

  novelDetails: function (url) {
    var html = Http.get(url, "{}");
    var nd = nextData(html);
    var props = (nd && nd.props && nd.props.pageProps) || {};
    var serie = (props.serie && props.serie.serie_data) || {};
    var data = serie.data || {};
    var genres = (serie.genres || []).map(function (id) { return GENRES[id - 1]; })
      .filter(function (g) { return !!g; })
      .map(function (g) { return g.replace(/-/g, " "); });
    (props.tags || []).forEach(function (t) {
      var title = t && t.title ? resolveTokens(String(t.title).trim()) : "";
      if (title && genres.indexOf(title) < 0) genres.push(title);
    });
    var status = serie.status === 0 ? "Ongoing" : (serie.status === 1 ? "Completed" : "");
    return JSON.stringify({
      title: resolveTokens(data.title || ""),
      cover: data.image || null,
      author: resolveTokens(data.author || ""),
      description: resolveTokens(data.description || ""),
      genres: genres,
      status: status,
    });
  },

  chapterList: function (url) {
    var p = parseNovelPath(url);
    if (!p) return JSON.stringify([]);
    var chapters = [];
    for (var start = 1; start < 100000; start += 500) {
      var res = JSON.parse(Http.get(
        SITE + "/api/chapters/" + p.rawId + "?start=" + start + "&end=" + (start + 499),
        "{}",
      ));
      var batch = res.chapters || (res.data && res.data.chapters) || [];
      batch.forEach(function (c) {
        chapters.push({
          name: resolveTokens(c.title || c.name || ("Chapter " + c.order)),
          url: novelUrl(p.rawId, p.slug) + "/chapter-" + c.order,
          chapterNumber: c.order,
          dateUpload: c.updated_at ? Date.parse(c.updated_at.replace(" ", "T").replace(/\+00$/, "Z")) || 0 : 0,
          locked: !!c.locked,
        });
      });
      if (batch.length < 500) break;
    }
    chapters.sort(function (a, b) { return a.chapterNumber - b.chapterNumber; });
    return JSON.stringify(chapters);
  },

  chapterContent: function (url) {
    var m = String(url).match(/serie-(\d+)\/[^/]+\/chapter-(\d+)/);
    if (!m) throw new Error("WTR-LAB: unrecognised chapter URL " + url);
    var res = JSON.parse(Http.post(
      SITE + "/api/reader/get",
      JSON.stringify({
        translate: "ai", language: "en", raw_id: +m[1], chapter_no: +m[2], retry: false, force_retry: false,
      }),
      JSON.stringify({ "Content-Type": "application/json", Accept: "application/json", Referer: url }),
    ));

    var notice = "<p><i>This chapter has no AI translation on WTR-LAB yet. New chapters stay locked " +
      "until readers unlock them on the site; check back later or open it in WebView.</i></p>";
    if (!res || res.success === false || res.error || !res.content_url) return notice;

    // Only ever follow a content URL on WTR-LAB itself.
    var contentUrl = /^https?:\/\//i.test(res.content_url) ? res.content_url : SITE + res.content_url;
    if (contentUrl.indexOf(SITE + "/") !== 0) return notice;

    var payload = JSON.parse(Http.get(contentUrl, JSON.stringify({ Referer: url })));
    var data = payload && payload.data && payload.data.data;
    if (!data || !Array.isArray(data.body)) return notice;

    var terms = (data.glossary_data && data.glossary_data.terms) || [];
    var html = "";
    data.body.forEach(function (line) {
      if (typeof line !== "string") return;
      var text = resolveTokens(line).replace(/(?:wtr-lab\s+)?※(\d+)[⛬〓]/g, function (t, i) {
        return terms[+i] ? terms[+i][0] : t;
      });
      text = text.replace(/\[\s*image\s*\]/gi, "").trim();
      if (text) html += "<p>" + escapeHtml(text) + "</p>";
    });
    return html || notice;
  },

};
