// The "High quality" translator's engine: Tencent's Hy-MT3 1.8B on llama.cpp. Loaded by
// src-tauri/src/translate_llm.rs with dlopen, only when someone picks it.
//
// It writes several texts at once: `kz_llm_start` puts one in a free place, and each `kz_llm_step` moves
// all of them on by a token. Four together write about twice as much per second as one alone. All of it
// belongs to one thread.
#include "ggml-cpu.h"
#include "llama.h"

#include <algorithm>
#include <cstring>
#include <vector>

struct Text {
    llama_sampler * pick = nullptr; // null: a free place
    std::vector<llama_token> todo;  // the prompt, or the token just written
    size_t fed = 0;                 // how much of `todo` the model has read
    int held = 0;                   // tokens of it in the model's memory
    int written = 0, most = 0;
    int at = -1;                    // where its answer is in the last batch
    long order = 0;
};

struct Engine {
    llama_model * model;
    llama_context * ctx;
    ggml_threadpool * pool;
    const llama_vocab * vocab;
    llama_batch batch;
    std::vector<Text> texts;
    long started = 0;
};

#define API extern "C" __attribute__((visibility("default")))
static const int BATCH = 1024;
/** Of a prompt read in one go while others are being written, so that those don't stand still. */
static const int SIP = 128;

static void let_go(Engine & e, int which) {
    Text & t = e.texts[which];
    if (!t.pick) return;
    llama_sampler_free(t.pick);
    llama_memory_seq_rm(llama_get_memory(e.ctx), which, -1, -1);
    t = Text{};
}

/// `together`: the most texts at once.
API void * kz_llm_open(const char * path, int threads, int together) {
    llama_log_set([](ggml_log_level, const char *, void *) {}, nullptr);
    llama_backend_init();
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    llama_model * model = llama_model_load_from_file(path, mp);
    if (!model) return nullptr;
    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = together > 1 ? 4096 : 2048; // shared by all
    cp.kv_unified = true;
    cp.n_seq_max = together;
    cp.n_batch = BATCH;
    cp.n_ubatch = 256;
    cp.n_threads = threads;
    cp.n_threads_batch = threads;
    llama_context * ctx = llama_init_from_model(model, cp);
    if (!ctx) {
        llama_model_free(model);
        return nullptr;
    }
    // Threads that stay, instead of new ones for every token.
    ggml_threadpool_params tp = ggml_threadpool_params_default(threads);
    ggml_threadpool * pool = ggml_threadpool_new(&tp);
    if (pool) llama_attach_threadpool(ctx, pool, nullptr);
    return new Engine{model, ctx, pool, llama_model_get_vocab(model), llama_batch_init(BATCH, 0, 1), std::vector<Text>(together)};
}

/// Takes on `prompt` (already in the model's own chat form). Returns its place, or below 0: -1 the prompt
/// is too long, -3 every place is taken.
API int kz_llm_start(void * handle, const char * prompt, int max_tokens) {
    Engine & e = *static_cast<Engine *>(handle);
    int which = 0;
    while (which < (int) e.texts.size() && e.texts[which].pick) which++;
    if (which == (int) e.texts.size()) return -3;
    std::vector<llama_token> tokens(std::strlen(prompt) + 8);
    const int n = llama_tokenize(e.vocab, prompt, (int) std::strlen(prompt), tokens.data(), (int) tokens.size(), false, true);
    if (n <= 0 || n > BATCH || n + 16 > (int) llama_n_ctx(e.ctx)) return -1;
    tokens.resize(n);
    Text & t = e.texts[which];
    t.todo = std::move(tokens);
    t.most = max_tokens;
    t.order = ++e.started;
    t.pick = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(t.pick, llama_sampler_init_penalties(llama_vocab_n_tokens(e.vocab), 64, 1.05f, 0.0f, 0.0f));
    llama_sampler_chain_add(t.pick, llama_sampler_init_greedy()); // no dice: always the likeliest word
    return which;
}

/// Gives a place back before its text is finished.
API void kz_llm_drop(void * handle, int which) { let_go(*static_cast<Engine *>(handle), which); }

/// Moves every text on. `on_text` gets each new piece (UTF-8, may end in the middle of a character) and
/// returns false to stop that text; `on_end` gets a finished text's tokens, or -4 when there was no room
/// for it beside the others (start it again later). Returns how many are left, or -2: the engine failed.
API int kz_llm_step(void * handle, bool (*on_text)(void *, int, const char *, int), void (*on_end)(void *, int, int), void * user) {
    Engine & e = *static_cast<Engine *>(handle);
    const int many = (int) e.texts.size(), room = (int) llama_n_ctx(e.ctx);
    auto end = [&](int which, int how) {
        let_go(e, which);
        on_end(user, which, how);
    };
    llama_batch & b = e.batch;
    for (;;) {
        b.n_tokens = 0;
        int held = 0, active = 0, newest = -1;
        bool writing = false;
        for (int i = 0; i < many; i++) {
            Text & t = e.texts[i];
            t.at = -1;
            if (!t.pick) continue;
            active++;
            held += t.held;
            writing |= t.written > 0;
            if (newest < 0 || t.order > e.texts[newest].order) newest = i;
        }
        if (!active) return 0;
        // Those being written first, then the prompts, oldest first.
        std::vector<int> turn;
        for (int i = 0; i < many; i++) if (e.texts[i].pick) turn.push_back(i);
        std::sort(turn.begin(), turn.end(), [&](int x, int y) {
            const Text & a = e.texts[x], & c = e.texts[y];
            return (a.written > 0) != (c.written > 0) ? a.written > 0 : a.order < c.order;
        });
        int sip = writing ? SIP : BATCH;
        for (int i : turn) {
            Text & t = e.texts[i];
            int n = std::min((int) (t.todo.size() - t.fed), BATCH - b.n_tokens);
            if (!t.written) {
                n = std::min(n, sip);
                sip -= n;
            }
            for (int k = 0; k < n; k++) {
                const int at = b.n_tokens++;
                b.token[at] = t.todo[t.fed + k];
                b.pos[at] = t.held + k;
                b.n_seq_id[at] = 1;
                b.seq_id[at][0] = i;
                b.logits[at] = t.fed + k + 1 == t.todo.size();
                if (b.logits[at]) t.at = at;
            }
        }
        if (held + b.n_tokens <= room) break;
        // Full: the newest waits for the others; one that's alone has simply become too long.
        if (active == 1) {
            end(newest, e.texts[newest].written);
            return 0;
        }
        end(newest, -4);
    }
    // What each text put into the batch.
    std::vector<int> added(many, 0);
    for (int i = 0; i < b.n_tokens; i++) added[b.seq_id[i][0]]++;
    if (llama_decode(e.ctx, b) != 0) {
        for (int i = 0; i < many; i++) let_go(e, i);
        return -2;
    }
    int left = 0;
    for (int i = 0; i < many; i++) {
        Text & t = e.texts[i];
        if (!t.pick) continue;
        t.fed += added[i];
        t.held += added[i];
        if (t.at >= 0) {
            llama_token next = llama_sampler_sample(t.pick, e.ctx, t.at);
            if (llama_vocab_is_eog(e.vocab, next)) {
                end(i, t.written);
                continue;
            }
            char piece[256];
            const int len = llama_token_to_piece(e.vocab, next, piece, sizeof piece, 0, false);
            t.written++;
            if ((len > 0 && !on_text(user, i, piece, len)) || t.written >= t.most) {
                end(i, t.written);
                continue;
            }
            t.todo.assign(1, next);
            t.fed = 0;
        }
        left++;
    }
    return left;
}

API void kz_llm_close(void * handle) {
    Engine * e = static_cast<Engine *>(handle);
    for (int i = 0; i < (int) e->texts.size(); i++) let_go(*e, i);
    llama_batch_free(e->batch);
    llama_free(e->ctx);
    if (e->pool) ggml_threadpool_free(e->pool);
    llama_model_free(e->model);
    delete e;
}
