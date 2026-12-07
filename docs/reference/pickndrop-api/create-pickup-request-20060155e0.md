# Create Pickup Request

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/v2/method/logi360.api.pickup_notification:
    post:
      summary: Create Pickup Request
      deprecated: false
      description: >
        ## Pickup Request


        **Endpoint:**  

        `POST {baseUrl}/api/v2/method/logi360.api.pickup_notification`


        **Description:** Sends pickup notifications to Pick & Drop and
        automatically assigns a rider based on the vendor configuration for
        pickup processing.


        **Headers:**

        ```

        Authorization: token <api_key>:<api_secret>

        Content-Type: application/json

        ```


        **Request Body:**

        | Field | Type | Required | Description |

        |-------|------|----------|-------------|

        | vendor_address | string | Yes | [Get Business Address
        API](https://pickndrop.apidog.io/get-business-address-20060150e0)  |


        **Example Request:**

        ```javascript

        let headersList = {
          "Authorization": "token bf1a7ce75dacf51:63b8931e70aee27",
          "Content-Type": "application/json"
        };


        let bodyContent = JSON.stringify({
          "vendor_address": "Lalitpur, Kupantool"
        });


        let response = await
        fetch("https://app-t.pickndropnepal.com/api/v2/method/logi360.api.pickup_notification",
        { 
          method: "POST",
          body: bodyContent,
          headers: headersList
        });


        let data = await response.text();

        console.log(data);

        ```


        ---


        ## Environments


        | Environment | Base URL |

        |-------------|----------|

        | Test        | `https://app-t.pickndropnepal.com` |

        | Production  | `https://pickndropnepal.com` |
      tags:
        - Pickup Request
      parameters:
        - name: Authorization
          in: header
          description: ''
          required: false
          example: token bf1a7ce75dacf51:63b8931e70aee27
          schema:
            type: string
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                vendor_address:
                  type: string
              x-apidog-orders:
                - vendor_address
            examples: {}
      responses:
        '200':
          description: Pickup notification created successfully.
          content:
            application/json:
              schema:
                type: object
                properties:
                  message:
                    type: object
                    properties:
                      status:
                        type: string
                      message:
                        type: string
                      data:
                        type: string
                    required:
                      - status
                      - message
                      - data
                    x-apidog-orders:
                      - status
                      - message
                      - data
                required:
                  - message
                x-apidog-orders:
                  - message
              examples:
                '1':
                  summary: Success
                  value:
                    message:
                      status: success
                      message: Pickup notification created successfully.
                      data: qam0romfj6
                '2':
                  summary: Success
                  value:
                    message:
                      status: error
                      error_code: error_code
                      message: message
          headers: {}
          x-apidog-name: OK
        '400':
          description: Error creating pickup notification.
          content:
            application/json:
              schema:
                type: object
                properties:
                  message:
                    type: object
                    properties:
                      status:
                        type: string
                      error_code:
                        type: string
                      message:
                        type: string
                    required:
                      - status
                      - error_code
                      - message
                    x-apidog-orders:
                      - status
                      - error_code
                      - message
                required:
                  - message
                x-apidog-orders:
                  - message
          headers: {}
          x-apidog-name: Bad Request
      security: []
      x-apidog-folder: Pickup Request
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-20060155-run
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
