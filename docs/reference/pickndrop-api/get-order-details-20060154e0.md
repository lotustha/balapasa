# Get Order Details

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/method/logi360.api.get_order_details:
    get:
      summary: Get Order Details
      deprecated: false
      description: >
        ## Get Order Details


        **Endpoint:**  

        `GET
        https://app-t.pickndropnepal.com/api/method/logi360.api.get_order_details`


        **Description:** Retrieves detailed information about an order.


        **Headers:**

        ```

        Authorization: token <api_key>:<api_secret>

        Content-Type: application/json

        ```


        **Request Query/Body:**  

        | Field | Type | Required | Description |

        |-------|------|----------|-------------|

        | order_id | string | Yes | Order ID / Reference ID |


        **Example Request:**

        ```javascript

        let headersList = {
          "Authorization": "token bf1a7ce75dacf51:63b8931e70aee27",
          "Content-Type": "application/json"
        };


        let bodyContent = JSON.stringify({
          "order_id":"YCP-001"
        });


        let response = await
        fetch("https://app-t.pickndropnepal.com/api/method/logi360.api.get_order_details",
        { 
          method: "GET",
          body: bodyContent,
          headers: headersList
        });


        let data = await response.text();

        console.log(data);

        ```
      tags:
        - Get Order Status Information
      parameters:
        - name: order_id
          in: query
          description: ''
          required: true
          example: YGJ-020
          schema:
            type: string
        - name: Authorization
          in: header
          description: ''
          required: false
          example: token bf1a7ce75dacf51:63b8931e70aee27
          schema:
            type: string
      responses:
        '200':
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
                      message:
                        type: string
                      data:
                        type: array
                        items:
                          type: object
                          properties:
                            order_name:
                              type: string
                            vendor_id:
                              type: string
                            pickup_branch:
                              type: string
                            reference_id:
                              type: string
                            status:
                              type: string
                            failed_attempt:
                              type: integer
                            customer_name:
                              type: string
                            primary_mobile_no:
                              type: string
                            secondary_mobile_no:
                              type: string
                            name_of_city_area:
                              type: string
                            location:
                              type: string
                            creation:
                              type: string
                            modified:
                              type: string
                            package_weight:
                              type: integer
                            weight_uom:
                              type: string
                            delivery_amount:
                              type: string
                            cod_amount:
                              type: string
                            order_type:
                              type: string
                            delivered_date:
                              type: string
                            received_date:
                              type: string
                            order_description:
                              type: string
                            instruction:
                              type: string
                            comments:
                              type: array
                              items:
                                type: object
                                properties:
                                  timestamp:
                                    type: string
                                  comment:
                                    type: string
                                  comment_by:
                                    type: string
                                required:
                                  - timestamp
                                  - comment
                                  - comment_by
                                x-apidog-orders:
                                  - timestamp
                                  - comment
                                  - comment_by
                            status_logs:
                              type: array
                              items:
                                type: object
                                properties:
                                  timestamp:
                                    type: string
                                  status:
                                    type: string
                                  log:
                                    type: string
                                x-apidog-orders:
                                  - timestamp
                                  - status
                                  - log
                            pickup_branch_details:
                              type: object
                              properties:
                                description:
                                  type: string
                                code:
                                  type: string
                              required:
                                - description
                                - code
                              x-apidog-orders:
                                - description
                                - code
                            destination_branch:
                              type: string
                            destination_branch_details:
                              type: object
                              properties:
                                description:
                                  type: string
                                code:
                                  type: string
                              required:
                                - description
                                - code
                              x-apidog-orders:
                                - description
                                - code
                          x-apidog-orders:
                            - order_name
                            - vendor_id
                            - pickup_branch
                            - reference_id
                            - status
                            - failed_attempt
                            - customer_name
                            - primary_mobile_no
                            - secondary_mobile_no
                            - name_of_city_area
                            - location
                            - creation
                            - modified
                            - package_weight
                            - weight_uom
                            - delivery_amount
                            - cod_amount
                            - order_type
                            - delivered_date
                            - received_date
                            - order_description
                            - instruction
                            - comments
                            - status_logs
                            - pickup_branch_details
                            - destination_branch
                            - destination_branch_details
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
                      message: Order details retrieved successfully.
                      data:
                        - order_name: YCP-001
                          vendor_id: Hmmm-EBV
                          pickup_branch: KATHMANDU VALLEY
                          reference_id: '123'
                          status: Open
                          failed_attempt: 0
                          customer_name: Vishal Pokhrel
                          primary_mobile_no: '8976211234'
                          secondary_mobile_no: ''
                          name_of_city_area: Lalitpur
                          location: Ktm
                          creation: '2025-03-16 13:59:48.684794'
                          modified: '2025-03-16 14:05:34.551164'
                          package_weight: 1
                          weight_uom: Kg
                          delivery_amount: '100'
                          cod_amount: '400.0'
                          order_type: Regular
                          delivered_date: ''
                          received_date: ''
                          order_description: ''
                          instruction: ''
                          comments:
                            - timestamp: '2025-03-19 15:34:13'
                              comment: YCP-001
                              comment_by: Pick & Drop Staff
                            - timestamp: '2025-03-16 14:00:33'
                              comment: hmm k xa
                              comment_by: Pick & Drop Staff
                          status_logs:
                            - timestamp: '2025-03-16 13:59:48.731005'
                              status: Open
                              log: Order created
                          pickup_branch_details:
                            description: KATHMANDU VALLEY, BHAKTAPUR, LALITPUR
                            code: KTM
                          destination_branch: KATHMANDU VALLEY
                          destination_branch_details:
                            description: KATHMANDU VALLEY, BHAKTAPUR, LALITPUR
                            code: KTM
                '2':
                  summary: Success
                  value:
                    message:
                      status: error
                      message: error_message
                      code: error_code
          headers: {}
          x-apidog-name: OK
        '400':
          description: Error retrieving order details.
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
                      code:
                        type: string
                    required:
                      - status
                      - message
                      - code
                    x-apidog-orders:
                      - status
                      - message
                      - code
                  01K2Y6W36QPEJJXPDYH7S6RZQK:
                    type: string
                required:
                  - message
                  - 01K2Y6W36QPEJJXPDYH7S6RZQK
                x-apidog-orders:
                  - message
                  - 01K2Y6W36QPEJJXPDYH7S6RZQK
          headers: {}
          x-apidog-name: Bad Request
      security: []
      x-apidog-folder: Get Order Status Information
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-20060154-run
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
