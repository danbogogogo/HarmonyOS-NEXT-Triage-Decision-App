import { http } from '@kit.NetworkKit';
import {
  AgentTransport,
  AgentTransportRequest,
  AgentTransportResponse,
  buildOpenAiRequestBody,
  extractOpenAiContent
} from '../core/AgentCore';

export class OpenAiCompatibleClient implements AgentTransport {
  async complete(request: AgentTransportRequest): Promise<AgentTransportResponse> {
    if (!request.config.endpoint.startsWith('https://')) {
      return {
        ok: false,
        content: '',
        error: 'LLM Endpoint 必须使用 HTTPS'
      };
    }

    const httpRequest = http.createHttp();
    try {
      const response = await httpRequest.request(request.config.endpoint, {
        method: http.RequestMethod.POST,
        header: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${request.config.apiKey}`
        },
        extraData: buildOpenAiRequestBody(request),
        expectDataType: http.HttpDataType.STRING,
        connectTimeout: request.config.timeoutMs,
        readTimeout: request.config.timeoutMs,
        usingCache: false
      });
      const statusCode = Number(response.responseCode);
      if (statusCode < 200 || statusCode >= 300) {
        return {
          ok: false,
          content: '',
          error: `LLM 接口返回 HTTP ${statusCode}`
        };
      }
      const rawResponse: string = typeof response.result === 'string'
        ? response.result
        : JSON.stringify(response.result);
      const content = extractOpenAiContent(rawResponse);
      if (!content) {
        return {
          ok: false,
          content: '',
          error: 'LLM 响应缺少 choices[0].message.content'
        };
      }
      return {
        ok: true,
        content,
        error: ''
      };
    } catch (error) {
      return {
        ok: false,
        content: '',
        error: 'LLM 网络请求失败或超时'
      };
    } finally {
      httpRequest.destroy();
    }
  }
}
