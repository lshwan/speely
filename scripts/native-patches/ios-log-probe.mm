// Synthetic diagnostic executable for a project-owned iOS simulator.
// Exercises the actual upstream Objective-C++ wrapper and native framework.
#import <Foundation/Foundation.h>
#import "LlamaContext.h"
#include <capllama/ggml-impl.h>
#include <cstdio>

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 4) return 2;
        puts("SPEELY_IOS_PRIVACY_BEGIN"); fflush(stdout);
        @try {
            NSData *data = [NSData dataWithContentsOfFile:@(argv[2])];
            NSDictionary *fixture = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if (![fixture[@"scope"] hasPrefix:@"Synthetic"]) return 3;
            LlamaContext *context = [LlamaContext initWithParams:@{
                @"model": @(argv[1]), @"n_ctx": @4096, @"n_batch": @128,
                @"n_threads": @4, @"n_gpu_layers": @0
            } onProgress:^(unsigned int progress) {}];
            if (![context isModelLoaded]) return 4;
            NSArray *messages = @[
                @{@"role": @"system", @"content": fixture[@"system"]},
                @{@"role": @"user", @"content": @"{\"merchant\":\"산책 커피숍 SPEELY_PRIVATE_INPUT_7B39\"}"}
            ];
            NSString *json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:messages options:0 error:nil] encoding:NSUTF8StringEncoding];
            NSString *prompt = [context getFormattedChat:json withChatTemplate:@""];
            NSDictionary *result = [context completion:@{
                @"prompt": prompt, @"grammar": fixture[@"grammar"],
                @"n_predict": @80, @"temperature": @0, @"emit_partial_completion": @NO
            } onToken:^(NSMutableDictionary *token) {}];
            NSData *output = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
            BOOL written = [output writeToFile:@(argv[3]) atomically:YES];
            // Neither toggle direction may restore a payload sink. Exercise
            // the real native log functions and the wrapper callback route.
            for (NSNumber *enabled in @[@YES, @NO]) {
                [LlamaContext toggleNativeLog:[enabled boolValue] onEmitLog:^(NSString *level, NSString *text) {
                    puts("SPEELY_PRIVATE_CALLBACK");
                }];
                llama_log_internal(LM_GGML_LOG_LEVEL_ERROR, "SPEELY_PRIVATE_LLAMA_LOG\n");
                lm_ggml_log_internal(LM_GGML_LOG_LEVEL_ERROR, "SPEELY_PRIVATE_GGML_LOG\n");
            }
            [LlamaContext modelInfo:@"/SPEELY_PRIVATE_MISSING_MODEL.gguf" skip:@[]];
            [context invalidate];
            if (!written) return 5;
            puts("SPEELY_IOS_PRIVACY_END"); fflush(stdout);
            return 0;
        } @catch (NSException *exception) {
            // Never print exception descriptions: they can contain source text.
            fputs("SPEELY_IOS_PRIVACY_ERROR\n", stderr);
            return 6;
        }
    }
}
