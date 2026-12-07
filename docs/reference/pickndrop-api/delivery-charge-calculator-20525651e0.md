# Delivery Charge Calculator

## OpenAPI Specification

```yaml
openapi: 3.0.1
info:
  title: ''
  description: ''
  version: 1.0.0
paths:
  /api/method/logi360.api.get_delivery_rate:
    get:
      summary: Delivery Charge Calculator
      deprecated: false
      description: >
        # Delivery Charge Calculator API


        This API calculates delivery charges between branches based on package
        details.


        ## Base URLs

        - **Test:** `https://app-t.pickndropnepal.com`

        - **Production:** `https://pickndropnepal.com`


        ## Authentication

        Use API Token Authentication with the following header:


        `Authorization: token <api_key>:<api_secret>`


        Example:

        `Authorization: token bf1a7ce75dacf51:63b8931e70aee27`


        ## Endpoint

        ### GET `/api/method/logi360.api.get_delivery_rate`


        #### Description

        Retrieve delivery charges based on provided parameters.


        ### Headers

        - **Authorization (required):** `token <api_key>:<api_secret>`

        - **Accept:** `*/*`

        - **Content-Type:** `application/json`


        ## Request Body Fields


        | Field                 | Type     | Required |
        Description                                    | Example               |

        |-----------------------|----------|----------|------------------------------------------------|-----------------------|

        | **pickup_branch**      | string   | Yes      | The branch from where
        the package will be picked up. | `"KATHMANDU VALLEY"` |

        | **destination_branch** | string   | Yes      | The branch where the
        package will be delivered. | `"LALITPUR"`         |

        | **location**           | string   | Yes      | Specific location of
        the pickup.               | `"Balaju"`           |

        | **city_area**          | string   | Yes      | City or area where the
        pickup is located.     | `"Kathmandu"`        |

        | **package_width**      | integer  | Yes      | Width of the
        package.                          | `1`                  |

        | **package_height**     | integer  | Yes      | Height of the
        package.                         | `1`                  |

        | **package_length**     | integer  | Yes      | Length of the
        package.                         | `1`                  |

        | **package_weight**     | integer  | Yes      | Weight of the
        package.                         | `1`                  |

        | **size_uom**           | string   | Yes      | Unit of measurement for
        dimensions.           | `"cm"`               |

        | **weight_uom**         | string   | Yes      | Unit of measurement for
        weight.               | `"kg"`               |



        ### Example Request Body

        ```json

        {
          "pickup_branch": "KATHMANDU VALLEY",
          "destination_branch": "LALITPUR",
          "location": "Balaju",
          "city_area": "Kathmandu",
          "package_width": 1,
          "package_height": 1,
          "package_length": 1,
          "package_weight": 1,
          "size_uom": "cm",
          "weight_uom": "kg"
        }
      tags:
        - Delivery Charge Calculator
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
                pickup_branch:
                  type: string
                destination_branch:
                  type: string
                location:
                  type: string
                city_area:
                  type: string
                package_width:
                  type: integer
                package_height:
                  type: integer
                package_length:
                  type: integer
                package_weight:
                  type: integer
                size_uom:
                  type: string
                weight_uom:
                  type: string
              required:
                - pickup_branch
                - destination_branch
                - location
                - city_area
                - package_width
                - package_height
                - package_length
                - package_weight
                - size_uom
                - weight_uom
              x-apidog-orders:
                - pickup_branch
                - destination_branch
                - location
                - city_area
                - package_width
                - package_height
                - package_length
                - package_weight
                - size_uom
                - weight_uom
            example:
              pickup_branch: KATHMANDU VALLEY
              destination_branch: LALITPUR
              location: Balaju
              city_area: Kathmandu
              package_width: 1
              package_height: 1
              package_length: 1
              package_weight: 1
              size_uom: cm
              weight_uom: kg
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
                        type: object
                        properties:
                          delivery_amount:
                            type: integer
                        required:
                          - delivery_amount
                        x-apidog-orders:
                          - delivery_amount
                      surge_price:
                        type: integer
                      total_delivery_sum:
                        type: integer
                      result:
                        type: integer
                    required:
                      - status
                      - message
                      - data
                      - surge_price
                      - total_delivery_sum
                      - result
                    x-apidog-orders:
                      - status
                      - message
                      - data
                      - surge_price
                      - total_delivery_sum
                      - result
                required:
                  - message
                x-apidog-orders:
                  - message
              example:
                message:
                  status: success
                  message: Delivery rate retrieved successfully.
                  data:
                    delivery_amount: 100
                  surge_price: 0
                  total_delivery_sum: 100
                  result: 0
          headers: {}
          x-apidog-name: Success
      security: []
      x-apidog-folder: Delivery Charge Calculator
      x-apidog-status: released
      x-run-in-apidog: https://app.apidog.com/web/project/1032358/apis/api-20525651-run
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
