# Cancel Order

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/method/logi360.api.cancel_order:
    put:
      summary: Cancel Order
      deprecated: false
      description: >-
        ## Cancel Order


        **Endpoint:**  

        `PUT {baseUrl}/api/method/logi360.api.cancel_order`


        **Description:** Cancels an existing order.


        **Headers:**

        ```

        Authorization: token <api_key>:<api_secret>

        Content-Type: application/json

        ```


        **Request Body:**

        | Field | Type | Required | Description |

        |-------|------|----------|-------------|

        | orderID | string | Yes | Order ID to cancel |


        **Example Request:**

        ```javascript

        let headersList = {
          "Authorization": "token bf1a7ce75dacf51:63b8931e70aee27",
          "Content-Type": "application/json"
        };


        let bodyContent = JSON.stringify({
          "orderID": "XGAD-8"
        });


        let response = await
        fetch("https://app-t.pickndropnepal.com/api/method/logi360.api.cancel_order",
        { 
          method: "PUT",
          body: bodyContent,
          headers: headersList
        });


        let data = await response.text();

        console.log(data);

        ```
      tags:
        - Orders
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
                orderID:
                  type: string
                  x-apidog-mock: '{{$string.alphanumeric}}'
              required:
                - orderID
              x-apidog-orders:
                - orderID
            example:
              orderID: XGAD-8
      responses:
        '200':
          description: Order canceled successfully.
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
              example:
                message:
                  status: success
                  message: Order canceled successfully.
                  data: XGAD-8
          headers: {}
          x-apidog-name: OK
        '400':
          description: ''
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
              example:
                message:
                  status: error
                  error_code: '404'
                  message: Order Not Found
          headers: {}
          x-apidog-name: Bad Request
      security: []
      x-apidog-folder: Orders
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-20060152-run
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
