import { AiChatClient } from './ai-chat.mjs';
import { readBoundedBody } from './bounded-body.mjs';
import { ChatError } from '../chat/policy.mjs';
export class AiLearningClient extends AiChatClient {
  async binary(action, data, mediaType) {
    try {
      const options = this.options(AbortSignal.timeout(90000));
      const response = await this.fetchImpl(new URL(`/internal/learning/${action}`, this.baseUrl), { ...options, method: data ? 'POST' : 'GET', headers: { ...options.headers, ...(data && { 'Content-Type': mediaType }) }, ...(data && { body: data }) });
      const result = JSON.parse((await readBoundedBody(response.body, 150000)).toString());
      if (!response.ok) {
        const known = { invalid_file: 'Choose a valid supported photo or PDF.', invalid_pdf: 'Choose a valid PDF.', encrypted_pdf: 'Choose an unencrypted PDF.', pdf_page_limit_exceeded: 'The PDF exceeds the page limit.', file_too_large: 'This file exceeds the upload limit.', transcription_empty: 'No legible handwriting was found. Try a clearer photo.' };
        if ([413, 415, 422].includes(response.status) && known[result.error?.code]) { throw new ChatError(response.status, result.error.code, known[result.error.code]); }
        throw new Error();
      }
      return result;
    } catch (e) { if (e instanceof ChatError) { throw e; } throw new ChatError(503, 'handwriting_unavailable', 'Handwriting processing is temporarily unavailable. Your saved original is kept; retry when ready.'); }
  }
  async call(action, body) {
    try {
      const response = await this.fetchImpl(new URL(`/internal/learning/${action}`, this.baseUrl), { ...this.options(AbortSignal.timeout(90000)), method: 'POST', body: JSON.stringify(body) });
      if (!response.ok) { throw new Error(); }
      return JSON.parse((await readBoundedBody(response.body, 100000)).toString());
    } catch { throw new ChatError(503, 'assessment_unavailable', 'AI feedback is temporarily unavailable. Your answers are saved; you can retry.'); }
  }
}
