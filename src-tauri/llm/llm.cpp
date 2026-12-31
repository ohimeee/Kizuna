// The "High quality" translator's engine: Tencent's Hy-MT3 1.8B on llama.cpp. Loaded by
// src-tauri/src/translate_llm.rs with dlopen, only when someone picks it.
#include "llama.h"

#include <cstring>
#include <string>
#include <vector>

struct Engine {
    llama_model * model;
    llama_context * ctx;
    const llama_vocab * vocab;
};

#define API extern "C" __attribute__((visibility("default")))

API void * kz_llm_open(const char * path, int threads) {
    llama_log_set([](ggml_log_level, const char *, void *) {}, nullptr);
    llama_backend_init();
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    llama_model * model = llama_model_load_from_file(path, mp);
    if (!model) return nullptr;
    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = 2048;
    cp.n_batch = 1024;
    cp.n_ubatch = 256;
    cp.n_threads = threads;
    cp.n_threads_batch = threads;
    llama_context * ctx = llama_init_from_model(model, cp);
    if (!ctx) {
        llama_model_free(model);
        return nullptr;
    }
    return new Engine{model, ctx, llama_model_get_vocab(model)};
}

// Answers `prompt` (already in the model's own chat form). `on_text` gets each piece (UTF-8, may end in
// the middle of a character) and returns false to stop. Returns the tokens written, or below 0:
// -1 the prompt is too long, -2 the engine failed.
API int kz_llm_answer(void * handle, const char * prompt, int max_tokens, bool (*on_text)(void *, const char *, int), void * user) {
    Engine & e = *static_cast<Engine *>(handle);
    std::vector<llama_token> tokens(std::strlen(prompt) + 8);
    const int n = llama_tokenize(e.vocab, prompt, (int) std::strlen(prompt), tokens.data(), (int) tokens.size(), false, true);
    if (n <= 0 || n + 16 > (int) llama_n_ctx(e.ctx)) return -1;
    if (n > (int) llama_n_batch(e.ctx)) return -1;
    llama_memory_clear(llama_get_memory(e.ctx), true);
    llama_sampler * pick = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(pick, llama_sampler_init_penalties(llama_vocab_n_tokens(e.vocab), 64, 1.05f, 0.0f, 0.0f));
    llama_sampler_chain_add(pick, llama_sampler_init_greedy()); // the same text always gives the same translation
    int written = 0, failed = 0;
    llama_batch batch = llama_batch_get_one(tokens.data(), n);
    llama_token next;
    while (written < max_tokens && n + written < (int) llama_n_ctx(e.ctx)) {
        if (llama_decode(e.ctx, batch) != 0) {
            failed = 1;
            break;
        }
        next = llama_sampler_sample(pick, e.ctx, -1);
        if (llama_vocab_is_eog(e.vocab, next)) break;
        char piece[256];
        const int len = llama_token_to_piece(e.vocab, next, piece, sizeof piece, 0, false);
        written++;
        if (len > 0 && !on_text(user, piece, len)) break;
        batch = llama_batch_get_one(&next, 1);
    }
    llama_sampler_free(pick);
    return failed ? -2 : written;
}

API void kz_llm_close(void * handle) {
    Engine * e = static_cast<Engine *>(handle);
    llama_free(e->ctx);
    llama_model_free(e->model);
    delete e;
}
