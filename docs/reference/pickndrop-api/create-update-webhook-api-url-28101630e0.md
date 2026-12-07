# Create / Update Webhook API URL

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/v2/create_webhook:
    post:
      summary: Create / Update Webhook API URL
      deprecated: false
      description: |+
        **Endpoint**  
        POST https://pickndropnepal.com/api/v2/create_webhook

      tags:
        - Webhook
      parameters: []
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                request_url:
                  type: string
                webhook_secret:
                  type: string
                enabled:
                  type: boolean
              required:
                - request_url
                - webhook_secret
                - enabled
              x-apidog-orders:
                - request_url
                - webhook_secret
                - enabled
            example:
              request_url: https://example.com/webhook/order-status
              webhook_secret: whsec_demo_123456
              enabled: true
      responses:
        '200':
          description: ''
          content:
            application/json:
              schema:
                type: object
                properties:
                  data:
                    type: object
                    properties:
                      status:
                        type: string
                      message:
                        type: string
                    required:
                      - status
                      - message
                    x-apidog-orders:
                      - status
                      - message
                required:
                  - data
                x-apidog-orders:
                  - data
              example:
                data:
                  status: success
                  message: Webhook created successfully
          headers: {}
          x-apidog-name: Success
      security: []
      x-apidog-folder: Webhook
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-28101630-run
components:
  schemas: {}
  securitySchemes:
    ApiTokenAuth:
      type: apikey
      in: header
      name: Authorization
      description: 'Format: token <api_key>:<api_secret>'
servers:
  - url: https://app-t.pickndropnepal.com
    description: Test Environment
  - url: https://pickndropnepal.com
    description: Production Environment
security:
  - ApiTokenAuth: []
    x-apidog:
      schemeGroups:
        - id: 44qFUSysVW2GKLbPKOV1o
          schemeIds:
            - ApiTokenAuth
      required: true
      use:
        id: 44qFUSysVW2GKLbPKOV1o
      scopes:
        44qFUSysVW2GKLbPKOV1o:
          ApiTokenAuth: []

```
